import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { serviceRechargeUpgradeState } from './serviceShuttleRecharge';

type Fields = Record<string, unknown>;
const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  const snapshot = (path: string) => {
    const fields = documents.get(path);
    return {
      exists: fields !== undefined,
      id: path.split('/').at(-1) ?? '',
      ref: ref(path),
      get: (field: string) => fields?.[field],
      data: () => fields,
    };
  };
  // A fleet-group collection read answers with every stored group (#647).
  const collection = (path: string) => ({ docs: [...documents.keys()]
    .filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
    .map(snapshot) });
  const get = vi.fn(async (target: { path: string }) => target.path.endsWith('/fleetGroups')
    ? collection(target.path) : snapshot(target.path));
  const set = vi.fn((target: { path: string }, fields: Fields) =>
    documents.set(target.path, { ...fields }));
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
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) =>
    callback({ get, set, update }));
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
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); }
  },
  onCall: (optionsOrHandler: unknown, maybeHandler?: (request: unknown) => unknown) => ({
    run: maybeHandler ?? optionsOrHandler,
  }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }),
}));

import {
  advanceEndeavourResearchTrack,
  readEndeavourResearchWorkspace,
  upgradeEndeavourFieldTargets,
} from './index';
import { attackRestrictedTurnPhase, declaredSplitAttack, wolfAttackStatePath } from './testing/splitFleetAttack';
import { coordinationWindowCases } from './testing/coordinationWindowCases';

const targets = (...pairs: readonly [string, string][]) =>
  pairs.map(([shipId, systemId]) => ({ shipId, systemId }));
const command = {
  sessionId: 's1',
  requestId: 'upgrade-1',
  expectedHostShipId: 'shepherd',
  expectedControlRevision: 3,
  expectedUpgradeRevision: 0,
  expectedCycle: 3,
  targets: targets(['shepherd', 'reactor'], ['aegis', 'reactor']),
};
const request = (data: Fields, uid = 'holder') =>
  ({ data, auth: { uid } }) as CallableRequest<Fields>;
const put = (path: string, fields: Fields) => mock.documents.set(path, { ...fields });

beforeEach(() => {
  mock.documents.clear();
  mock.get.mockClear();
  mock.set.mockClear();
  mock.update.mockClear();
  put('sessions/s1', {
    phase: 'active',
    currentTurn: 3,
    activeRoleIds: ['shepherd-scientist'],
    activeVesselIds: ['shepherd', 'aegis', 'quellon'],
    turnPhase: {
      turn: 3,
      teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
      openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    shuttleDockings: [{ shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: 'now' }],
    shuttleControl: {
      endeavour: {
        shuttleId: 'endeavour', ownerRoleId: 'shepherd-scientist',
        ownerUid: 'holder', holderUid: 'holder', revision: 3,
      },
    },
    shuttleFuelled: { endeavour: false },
    shipResources: {
      shepherd: { ore: 0, fuel: 4, food: 10, water: 8, materials: 7, securityTeams: 2 },
      aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 8, securityTeams: 9 },
      quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 2 },
    },
    shipUpgrades: { shepherd: [], aegis: ['storage'], quellon: [] },
  });
  put('sessions/s1/serverState/endeavourResearch', { reactor: 1 });
  put('sessions/s1/players/holder', {
    role: 'player', connected: true, assignedRoleId: 'shepherd-scientist',
    fleetGroupId: 'fleet-1',
  });
  put('sessions/s1/fleetGroups/fleet-1', {
    id: 'fleet-1', vesselIds: ['shepherd', 'aegis', 'quellon'], memberUids: ['holder'],
  });
});

it('exports the Team research writer and private Scientist workspace from production Functions', async () => {
  const researchSession = mock.documents.get('sessions/s1')!;
  researchSession.turnPhase = {
    turn: 3,
    teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
    openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
  };

  await expect(readEndeavourResearchWorkspace.run(request({ sessionId: 's1' })))
    .resolves.toMatchObject({
      status: 'ready', sessionId: 's1', cycle: 3, researchRevision: 0,
      progress: { reactor: 1 },
      tracks: expect.arrayContaining([
        expect.objectContaining({ trackId: 'reactor', crossedBoxes: 1, currentMaterialCost: 7 }),
      ]),
    });

  await expect(advanceEndeavourResearchTrack.run(request({
    sessionId: 's1', requestId: 'research-callable-1',
    expectedControlRevision: 3, expectedResearchRevision: 0,
    expectedCycle: 3, trackId: 'reactor', funding: 'standard',
  }))).resolves.toMatchObject({
    status: 'committed', cycle: 3, researchRevision: 1,
    previousMaterialCost: 7, currentMaterialCost: 6, progress: { reactor: 2 },
  });
  expect(mock.documents.get('sessions/s1/serverState/endeavourResearch')).toEqual({ reactor: 2 });
  expect(mock.documents.get('sessions/s1/serverState/endeavourResearchCadence'))
    .toMatchObject({ cycle: 3, revision: 1 });
  expect(mock.documents.get('sessions/s1')).not.toHaveProperty('endeavourResearch');
});

it('charges each target ship at shared research cost and installs the upgrades for downstream consumers', async () => {
  await expect(upgradeEndeavourFieldTargets.run(request(command))).resolves.toEqual({
    status: 'committed', sessionId: 's1', requestId: 'upgrade-1',
    shuttleId: 'endeavour', cycle: 3, upgradeRevision: 1,
    appliedTargets: [
      { shipId: 'aegis', systemId: 'reactor' },
      { shipId: 'shepherd', systemId: 'reactor' },
    ],
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shipResources: { shepherd: { materials: 0 }, aegis: { materials: 1 } },
    shipUpgrades: { shepherd: ['reactor'], aegis: ['storage', 'reactor'] },
  });
  expect(mock.documents.get('sessions/s1')).not.toHaveProperty('endeavourResearchProgressByShip');
  expect(mock.documents.get('sessions/s1')).not.toHaveProperty('endeavourFieldUpgrades');
  expect(mock.documents.get('sessions/s1/serverState/endeavourResearch')).toEqual({ reactor: 1 });
  expect(mock.documents.get('sessions/s1/serverState/endeavourFieldUpgrades')).toMatchObject({
    cycle: 3, revision: 1,
    targets: expect.arrayContaining([
      expect.objectContaining({ shipId: 'shepherd', systemId: 'reactor', materialCost: 7 }),
      expect.objectContaining({ shipId: 'aegis', systemId: 'reactor', materialCost: 7 }),
    ]),
  });
  expect(serviceRechargeUpgradeState(
    mock.documents.get('sessions/s1')?.shipUpgrades,
    'aegis',
  )).toEqual(['storage', 'reactor']);
  expect(mock.documents.get('sessions/s1/events/endeavour-field-upgrade-upgrade-1'))
    .not.toHaveProperty('actorUid');
  expect(mock.documents.get('sessions/s1/events/endeavour-field-upgrade-upgrade-1'))
    .not.toHaveProperty('actorRoleId');
  expect(mock.documents.get('sessions/s1/events/endeavour-field-upgrade-upgrade-1'))
    .not.toHaveProperty('materialsSpentByShip');
});

it('advances the vessel action revision of each charged target ship only (#623)', async () => {
  mock.documents.get('sessions/s1')!.vesselActionRevisions = { shepherd: 4, aegis: 6, quellon: 9 };

  await expect(upgradeEndeavourFieldTargets.run(request(command)))
    .resolves.toMatchObject({ status: 'committed' });

  expect(mock.documents.get('sessions/s1')?.vesselActionRevisions)
    .toEqual({ shepherd: 5, aegis: 7, quellon: 9 });
});

it('returns only a bound stale CAS envelope when current server state still allows the selected targets', async () => {
  const commandForStale = {
    ...command,
    requestId: 'stale-upgrade-cas',
    targets: targets(['aegis', 'reactor']),
  };
  put('sessions/s1/serverState/endeavourFieldUpgrades', {
    cycle: 3, revision: 1,
    targets: [{ shipId: 'shepherd', systemId: 'reactor', trackId: 'reactor', materialCost: 7, crossedBox: 1 }],
  });

  await expect(upgradeEndeavourFieldTargets.run(request(commandForStale))).resolves.toEqual({
    status: 'stale', sessionId: 's1', requestId: 'stale-upgrade-cas', shuttleId: 'endeavour',
    targets: [{ shipId: 'aegis', systemId: 'reactor' }],
    expectedControlRevision: 3, currentControlRevision: 3,
    expectedUpgradeRevision: 0, currentUpgradeRevision: 1,
    expectedCycle: 3, currentCycle: 3,
  });

  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.documents.has('sessions/s1/events/endeavour-field-upgrade-stale-upgrade-cas')).toBe(false);
  expect(mock.documents.has('sessions/s1/commandReceipts/stale-upgrade-cas')).toBe(false);
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    shipResources: { aegis: { materials: 8 } }, shipUpgrades: { aegis: ['storage'] },
  });
});

it.each([
  ['conflicting Scientist seat', (actor: Record<string, unknown>) => { actor.seatId = 'shepherd-engineer'; }],
  ['replacement identity', (actor: Record<string, unknown>) => { actor.replacementRoleId = 'warrior-captain'; }],
])('does not disclose stale CAS state to an actor with %s', async (_label, mutate) => {
  const actor = mock.documents.get('sessions/s1/players/holder')!;
  mutate(actor);
  await expect(upgradeEndeavourFieldTargets.run(request({
    ...command, requestId: `stale-${_label.replaceAll(' ', '-')}`, expectedControlRevision: 2,
  }))).rejects.toMatchObject({ code: expect.any(String) });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('returns current control and cycle CAS only after live authority checks, and rejects future or lost authority', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const control = (session.shuttleControl as Fields).endeavour as Fields;
  control.revision = 4;
  const currentCycleReply = {
    status: 'stale', sessionId: 's1', requestId: command.requestId, shuttleId: 'endeavour',
    targets: [
      { shipId: 'aegis', systemId: 'reactor' },
      { shipId: 'shepherd', systemId: 'reactor' },
    ],
    expectedControlRevision: 3, currentControlRevision: 4,
    expectedUpgradeRevision: 0, currentUpgradeRevision: 0,
    expectedCycle: 3, currentCycle: 3,
  };
  await expect(upgradeEndeavourFieldTargets.run(request(command))).resolves.toEqual(currentCycleReply);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();

  await expect(upgradeEndeavourFieldTargets.run(request({ ...command, requestId: 'future-cycle', expectedCycle: 4 })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(upgradeEndeavourFieldTargets.run(request({ ...command, requestId: 'lost-holder' }, 'intruder')))
    .rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('returns a newer live cycle for a still-eligible target and rejects a changed holder host binding', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.currentTurn = 4;
  session.turnPhase = {
    turn: 4, teamPhaseEndsAt: '2099-09-21T12:30:00.000Z',
    openAirspaceEndsAt: '2099-09-21T12:45:00.000Z',
    airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
  };
  await expect(upgradeEndeavourFieldTargets.run(request({
    ...command, requestId: 'stale-cycle-live', targets: targets(['aegis', 'reactor']),
  }))).resolves.toMatchObject({
    status: 'stale', expectedCycle: 3, currentCycle: 4,
    expectedControlRevision: 3, currentControlRevision: 3,
    expectedUpgradeRevision: 0, currentUpgradeRevision: 0,
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();

  session.currentTurn = 3;
  session.turnPhase = {
    turn: 3, teamPhaseEndsAt: '2099-09-21T12:00:00.000Z',
    openAirspaceEndsAt: '2099-09-21T12:15:00.000Z',
    airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
  };
  session.shuttleDockings = [{ shuttleId: 'endeavour', shipId: 'aegis', dockedAt: 'now' }];
  await expect(upgradeEndeavourFieldTargets.run(request({
    ...command, requestId: 'changed-host', targets: targets(['aegis', 'reactor']),
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('fails closed instead of offering stale retry when the selected console or current authority is no longer eligible', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.currentTurn = 4;
  session.turnPhase = {
    turn: 4, teamPhaseEndsAt: '2099-09-21T12:30:00.000Z',
    openAirspaceEndsAt: '2099-09-21T12:45:00.000Z',
    airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
  };
  const currentCycleCommand = {
    ...command, requestId: 'stale-cycle-ineligible', expectedCycle: 3,
    targets: targets(['quellon', 'reactor']),
  };
  session.shipUpgrades = { shepherd: [], aegis: ['storage'], quellon: ['reactor'] };
  await expect(upgradeEndeavourFieldTargets.run(request(currentCycleCommand)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();

  session.shipUpgrades = { shepherd: [], aegis: ['storage'], quellon: [] };
  (session.turnPhase as Fields).airspace = { state: 'restricted', tickerActive: true, pressAccess: false };
  await expect(upgradeEndeavourFieldTargets.run(request({ ...currentCycleCommand, requestId: 'stale-cycle-team-phase' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('does not reveal the private research cost when a target ship lacks materials', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const resources = session.shipResources as Record<string, Fields>;
  resources.aegis = { ...resources.aegis, materials: 6 };

  const error = await upgradeEndeavourFieldTargets.run(request({
    ...command,
    requestId: 'insufficient-private-cost',
    targets: targets(['aegis', 'reactor']),
  })).catch((cause: unknown) => cause);

  expect(error).toMatchObject({ code: 'failed-precondition' });
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).message).not.toContain('7');
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('derives the four-target extension from server fuel and rejects client fuel claims', async () => {
  const threeTargets = {
    ...command,
    requestId: 'upgrade-fuelled',
    targets: targets(
      ['shepherd', 'reactor'], ['aegis', 'reactor'], ['quellon', 'reactor'],
    ),
  };
  await expect(upgradeEndeavourFieldTargets.run(request({ ...threeTargets, fuelled: true })))
    .rejects.toMatchObject({ code: 'invalid-argument' });
  await expect(upgradeEndeavourFieldTargets.run(request(threeTargets)))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();

  const session = mock.documents.get('sessions/s1')!;
  session.shuttleFuelled = { endeavour: true };
  session.shipResources = {
    shepherd: { ore: 0, fuel: 4, food: 10, water: 8, materials: 20, securityTeams: 2 },
    aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 30, securityTeams: 9 },
    quellon: { ore: 0, fuel: 3, food: 10, water: 8, materials: 20, securityTeams: 2 },
  };
  const fourTargets = {
    ...threeTargets,
    targets: targets(
      ['shepherd', 'reactor'], ['aegis', 'reactor'], ['quellon', 'reactor'],
      ['aegis', 'jump-drive'],
    ),
  };
  await expect(upgradeEndeavourFieldTargets.run(request(fourTargets))).resolves.toMatchObject({
    appliedTargets: [{}, {}, {}, {}],
  });
  const writesAfterFourTargets = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(upgradeEndeavourFieldTargets.run(request({
    ...fourTargets,
    requestId: 'upgrade-over-four',
    expectedUpgradeRevision: 1,
    targets: targets(
      ['shepherd', 'reactor'], ['aegis', 'reactor'], ['quellon', 'reactor'],
      ['aegis', 'jump-drive'], ['shepherd', 'jump-drive'],
    ),
  }))).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writesAfterFourTargets);
});

it('rejects a non-holder, a target outside the holder fleet, and a missing docking without writes', async () => {
  await expect(upgradeEndeavourFieldTargets.run(request(command, 'intruder')))
    .rejects.toMatchObject({ code: 'permission-denied' });

  const group = mock.documents.get('sessions/s1/fleetGroups/fleet-1')!;
  group.vesselIds = ['shepherd'];
  await expect(upgradeEndeavourFieldTargets.run(request({
    ...command, requestId: 'outside-group', targets: targets(['aegis', 'reactor']),
  }))).rejects.toMatchObject({ code: 'permission-denied' });

  group.vesselIds = ['shepherd', 'aegis', 'quellon'];
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleDockings = [];
  await expect(upgradeEndeavourFieldTargets.run(request({ ...command, requestId: 'undocked' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

// #647: a scout taxi carried the Scientist and Endeavour to AEGIS's part; Shepherd stayed behind.
it('refuses a field upgrade from a console a scout taxi carried into another part of a split fleet (#647)', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.fleetPartitionRevision = 1;
  session.shuttleDockings = [{ shuttleId: 'endeavour', shipId: 'aegis', dockedAt: 'now' }];
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['shepherd', 'quellon'], memberUids: [] });
  put('sessions/s1/fleetGroups/fleet-2', {
    id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['holder'], memberShipIds: { holder: 'aegis' },
  });
  mock.documents.get('sessions/s1/players/holder')!.fleetGroupId = 'fleet-2';
  await expect(upgradeEndeavourFieldTargets.run(request({
    ...command, requestId: 'upgrade-remote-console', expectedHostShipId: 'aegis',
    targets: targets(['aegis', 'reactor']),
  }))).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/another part of the fleet/) });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('refuses a non-holder\'s first request with the Endeavour-holder refusal it always gave', async () => {
  // Regression guard (#481, risk review 2 N11): the row dropped console-holder; the step still refuses a non-holder.
  // The Scientist still owns Endeavour but has handed its control to a connected fleet-mate.
  const session = mock.documents.get('sessions/s1')!;
  ((session.shuttleControl as Fields).endeavour as Fields).holderUid = 'borrower';
  put('sessions/s1/players/borrower', {
    role: 'player', connected: true, assignedRoleId: 'admiral', fleetGroupId: 'fleet-1',
  });
  mock.documents.get('sessions/s1/fleetGroups/fleet-1')!.memberUids = ['holder', 'borrower'];
  await expect(upgradeEndeavourFieldTargets.run(request({ ...command, requestId: 'non-holder' })))
    .rejects.toMatchObject({
      code: 'permission-denied', message: 'Only the current Endeavour holder may upgrade consoles.',
    });
  expect(mock.documents.has('sessions/s1/commandReceipts/non-holder')).toBe(false);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('fails closed when private research or authoritative fuel state is malformed', async () => {
  const session = mock.documents.get('sessions/s1')!;
  session.shuttleFuelled = { endeavour: 'fuelled' };
  await expect(upgradeEndeavourFieldTargets.run(request(command)))
    .rejects.toMatchObject({ code: 'failed-precondition' });

  session.shuttleFuelled = { endeavour: false };
  mock.documents.set('sessions/s1/serverState/endeavourResearch', { reactor: -1 });
  await expect(upgradeEndeavourFieldTargets.run(request({
    ...command,
    requestId: 'malformed-private-research',
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('requires the live Coordination phase and refuses forged target costs', async () => {
  const session = mock.documents.get('sessions/s1')!;
  (session.turnPhase as Fields).airspace = { state: 'restricted', tickerActive: true, pressAccess: false };
  await expect(upgradeEndeavourFieldTargets.run(request({ ...command, requestId: 'team-phase' })))
    .rejects.toMatchObject({ code: 'failed-precondition' });
  (session.turnPhase as Fields).airspace = { state: 'lifted', tickerActive: true, pressAccess: true };
  await expect(upgradeEndeavourFieldTargets.run(request({
    ...command,
    requestId: 'forged-cost',
    targets: [{ shipId: 'shepherd', systemId: 'reactor', materialCost: 0 }],
  }))) .rejects.toMatchObject({ code: 'invalid-argument' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('replays the exact command once without charging again', async () => {
  await upgradeEndeavourFieldTargets.run(request(command));
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  const session = mock.documents.get('sessions/s1')!;
  session.phase = 'debrief';
  await expect(upgradeEndeavourFieldTargets.run(request(command))).resolves.toMatchObject({
    status: 'replayed', upgradeRevision: 1,
  });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
  await expect(upgradeEndeavourFieldTargets.run(request({
    ...command,
    targets: targets(['shepherd', 'reactor']),
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

it('rejects a console that is already installed on a later cycle without charging', async () => {
  await upgradeEndeavourFieldTargets.run(request({
    ...command,
    targets: targets(['shepherd', 'reactor']),
  }));
  const session = mock.documents.get('sessions/s1')!;
  session.currentTurn = 4;
  session.turnPhase = {
    turn: 4,
    teamPhaseEndsAt: '2099-09-21T12:30:00.000Z',
    openAirspaceEndsAt: '2099-09-21T12:45:00.000Z',
    airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
  };
  const writes = mock.set.mock.calls.length + mock.update.mock.calls.length;
  await expect(upgradeEndeavourFieldTargets.run(request({
    ...command,
    requestId: 'repeat-installed-console',
    expectedCycle: 4,
    expectedUpgradeRevision: 1,
    targets: targets(['shepherd', 'reactor']),
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set.mock.calls.length + mock.update.mock.calls.length).toBe(writes);
});

// #651: a Wolf attack on one part of a split fleet holds only that part. The
// field upgrade reads the phase of its dock, Shepherd, and of every ship it
// targets. Shepherd and AEGIS are in fleet-1; Quellon is in fleet-2.
describe('an Endeavour field upgrade while a Wolf attack holds one part of a split fleet (#651)', () => {
  const dockPart = { id: 'fleet-1', vesselIds: ['shepherd', 'aegis'] };
  const otherPart = { id: 'fleet-2', vesselIds: ['quellon'] };
  function declareSplitAttack(target: typeof dockPart): void {
    mock.documents.get('sessions/s1')!.turnPhase = attackRestrictedTurnPhase(3);
    put('sessions/s1/fleetGroups/fleet-1', { ...dockPart, memberUids: ['holder'] });
    put('sessions/s1/fleetGroups/fleet-2', { ...otherPart, memberUids: [] });
    put(wolfAttackStatePath('s1'), declaredSplitAttack(3, target));
  }
  const phaseRefusal = 'Transfer is only available during Coordination Phase.';

  it.each([
    ['commits when the attack holds the other part', otherPart, command.targets, undefined],
    ['refuses when the attack holds the dock\'s part', dockPart, command.targets, phaseRefusal],
    ['refuses a target in the attacked part although the dock is spared', otherPart,
      targets(['shepherd', 'reactor'], ['quellon', 'reactor']), phaseRefusal],
  ] as const)('%s', async (_name, target, upgradeTargets, refusal) => {
    declareSplitAttack(target);
    const run = upgradeEndeavourFieldTargets.run(request({ ...command, targets: upgradeTargets }));
    if (refusal === undefined) {
      await expect(run).resolves.toMatchObject({ status: 'committed' });
    } else {
      await expect(run).rejects.toMatchObject({ code: 'failed-precondition', message: refusal });
      expect(mock.update).not.toHaveBeenCalled();
    }
  });
});

// #645 (craft-part-check review N5): the Endeavour upgrade checks its docked host, and the ships it
// upgrades, against the Scientist's own part of a split fleet through the shared part rule.
function splitEndeavourFleet(dockShipId: string): void {
  const session = mock.documents.get('sessions/s1')!;
  session.fleetPartitionRevision = 1;
  session.shuttleDockings = [{ shuttleId: 'endeavour', shipId: dockShipId, dockedAt: 'now' }];
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['shepherd', 'quellon'], memberUids: ['holder'],
    memberShipIds: { holder: 'shepherd' } });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['aegis'], memberUids: ['crew-2'],
    memberShipIds: { 'crew-2': 'aegis' } });
}

it('refuses, in the crew\'s words, upgrades from an Endeavour docked with the other part of a split fleet (#645)', async () => {
  splitEndeavourFleet('aegis');
  await expect(upgradeEndeavourFieldTargets.run(request({
    ...command, requestId: 'upgrade-host-away', expectedHostShipId: 'aegis', targets: targets(['shepherd', 'reactor']),
  }))).rejects.toMatchObject({ code: 'permission-denied',
    message: 'Your shuttle is docked with another part of the fleet. Its upgrades wait until the fleet rejoins.' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('refuses, in the crew\'s words, an upgrade on a ship in the other part of a split fleet (#645)', async () => {
  splitEndeavourFleet('shepherd');
  await expect(upgradeEndeavourFieldTargets.run(request({
    ...command, requestId: 'upgrade-target-away',
  }))).rejects.toMatchObject({ code: 'permission-denied',
    message: 'That ship or player is with another part of the fleet. Choose one in the same part; only a scout taxi crosses between parts.' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it('upgrades a ship in the Scientist\'s own part of a split fleet (#645)', async () => {
  splitEndeavourFleet('shepherd');
  await expect(upgradeEndeavourFieldTargets.run(request({
    ...command, requestId: 'upgrade-same-part', targets: targets(['shepherd', 'reactor']),
  }))).resolves.toMatchObject({ status: 'committed' });
});

// #679 round 7: the hold-aware Coordination window, shared with the other timed console callables.
coordinationWindowCases({
  name: 'Endeavour field upgrade', mock,
  run: (data, uid) => upgradeEndeavourFieldTargets.run(request(data, uid)),
  command, wrongActor: { uid: 'stranger', code: 'permission-denied' },
});

// #691: in cycle 1 no maintenance step has run yet, so the session holds no shuttle fuel record, and
// until the Endeavour's host reaches its Reactor step the record has no Endeavour entry. By the
// table, an unfuelled Endeavour upgrades two consoles; fuel adds two more.
describe('before maintenance stored the Endeavour\'s fuel (#691)', () => {
  const cycleOneCommand = { ...command, requestId: 'cycle-one', expectedCycle: 1 };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    delete session.shuttleFuelled;
  });

  it.each([
    ['no fuel record at all', undefined],
    ['a fuel record with no Endeavour entry', { blacksmith: true }],
  ])('commits two unfuelled Endeavour upgrades in cycle 1 with %s', async (_label, stored) => {
    if (stored !== undefined) mock.documents.get('sessions/s1')!.shuttleFuelled = stored;
    await expect(upgradeEndeavourFieldTargets.run(request(cycleOneCommand))).resolves.toMatchObject({
      status: 'committed', cycle: 1, appliedTargets: [{}, {}],
    });
  });

  it('still refuses a third upgrade in the same cycle because it needs fuel', async () => {
    await expect(upgradeEndeavourFieldTargets.run(request({
      ...cycleOneCommand,
      targets: targets(['shepherd', 'reactor'], ['aegis', 'reactor'], ['quellon', 'reactor']),
    }))).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(/at most 2 target consoles/) });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it.each([
    ['a list', []],
    ['a non-boolean Endeavour entry', { endeavour: 'fuelled' }],
  ])('still refuses a stored fuel record that is %s', async (_label, stored) => {
    mock.documents.get('sessions/s1')!.shuttleFuelled = stored;
    await expect(upgradeEndeavourFieldTargets.run(request(cycleOneCommand)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});

// 0.6.3 (#691): a third and fourth upgrade need fuel, so an unfuelled Endeavour's refusal for them
// carries the shuttle-not-fuelled reason and the client shows its fuel line. The seeded cycle-1 record
// stores the Endeavour as unfuelled. A wrong actor is refused first, without the reason.
describe('the Endeavour fuel refusal names fuel (#691)', () => {
  const thirdUpgrade = { ...command, requestId: 'unfuelled-third', expectedCycle: 1,
    targets: targets(['shepherd', 'reactor'], ['aegis', 'reactor'], ['quellon', 'reactor']) };
  beforeEach(() => {
    const session = mock.documents.get('sessions/s1')!;
    session.currentTurn = 1;
    session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
    session.shuttleFuelled = { endeavour: false };
  });

  it('refuses an unfuelled third upgrade with the shuttle-not-fuelled reason and writes nothing', async () => {
    await expect(upgradeEndeavourFieldTargets.run(request(thirdUpgrade))).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'conflict', reason: 'shuttle-not-fuelled' },
    });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });

  it('refuses a wrong actor first, without the fuel reason, and writes nothing', async () => {
    const refusal = await upgradeEndeavourFieldTargets.run(request(thirdUpgrade, 'stranger')).catch((cause: unknown) => cause);
    expect(refusal).toMatchObject({ code: 'permission-denied' });
    expect((refusal as { details?: { reason?: unknown } }).details?.reason).not.toBe('shuttle-not-fuelled');
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  });
});
