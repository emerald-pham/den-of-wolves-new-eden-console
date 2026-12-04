import { beforeEach, expect, it, vi } from 'vitest';
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import { createCurrentMemberSessionReader } from './memberSessionCallable';
import { emptyFleetTickerState, publishFleetTicker, repartitionFleetTicker } from './fleetTickerState';

// While the fleet is split, players may not communicate between its parts
// (Facilitator's Guide, split fleet; ticket 654). A member who joins mid-split
// with no role, seat or console waits in a holding area: the initial group is
// only where the server keeps them (#646), so they read no part's broadcasts or
// records until the facilitator's role assignment places them with their ship.

let records: Record<string, Record<string, unknown>>;
const snapshot = (path: string) => ({ id: path.split('/').at(-1), exists: !!records[path],
  data: () => records[path], get: (key: string) => records[path]?.[key] });
const db = { doc: (path: string) => ({ path }), collection: (path: string) => ({ path, collection: true }),
  runTransaction: async (read: (tx: unknown) => unknown) => read({ get: async ({ path, collection }: { path: string; collection?: boolean }) =>
    collection ? { docs: Object.keys(records).filter(key => key.startsWith(path + '/') && key.slice(path.length + 1).indexOf('/') < 0).map(snapshot) }
      : snapshot(path) }),
} as unknown as Firestore;
const projectSession = vi.fn((source: DocumentSnapshot, sessionId: string) => ({ ...source.data(), id: sessionId }));
const read = createCurrentMemberSessionReader({ db, projectSession });
const request = (uid: string) => ({ auth: { uid }, data: { sessionId: 's1' } });

const now = '2026-12-02T10:00:00.000Z';
const atc = {
  source: 'automatic' as const, priority: 50, text: 'AIRSPACE CONTROL // AIRSPACE OPEN',
  tone: 'normal' as const, gap: 'long' as const, passCount: 1, sourceId: 'airspace:2:lifted',
};
const convoy = {
  source: 'press' as const, priority: 50, text: 'SNN // CONVOY SIGHTED', tone: 'normal' as const,
  gap: 'long' as const, sourceId: 'd2',
};
const warning = {
  source: 'admiral' as const, priority: 80, text: 'ICSN ADMIRAL // RED ALERT', tone: 'danger' as const,
  sourceId: 'red-alert:3',
};
const pressDispatch = { dispatches: [{ id: 'd2', text: 'SNN // CONVOY SIGHTED' }], revision: 3 };
const fleetRedAlert = { active: true, revision: 3, text: 'RED ALERT' };
const formalAnnouncements = [
  { id: 'law-1', kind: 'binding-resolution', title: 'CURFEW LAW', details: 'All decks observe curfew.', decidedCycle: 1 },
];
const presidentialElection = {
  type: 'presidential-election', revision: 1, state: 'open',
  policy: { votingSystem: 'plurality', populationWeighting: 'equal', openCycle: 2, closeCycle: 2,
    vicePresidentEnabled: false, campaigning: 'open', supplyUse: 'prohibited',
    campaignInstructions: 'One short statement each.', tieRule: 'facilitator-choice' },
  candidates: [{ id: 'candidate-ada', displayName: 'Ada' }, { id: 'candidate-bo', displayName: 'Bo' }],
  tally: { president: { totalVotes: 1, totalWeight: 1, scores: { 'candidate-ada': 1 }, tiedCandidateIds: [] } },
};

/** fleet-1 (AEGIS, Dione) holds the Press and the Admiral; fleet-2 (Shepherd) has its own stream. */
function splitTicker() {
  let ticker = repartitionFleetTicker(publishFleetTicker('s1', emptyFleetTickerState(), atc, now), {
    groups: [{ id: 'fleet-1', sourceGroupIds: ['fleet-1'] }, { id: 'fleet-2', sourceGroupIds: ['fleet-1'] }],
    pressGroupId: 'fleet-1', aegisGroupId: 'fleet-1', salt: 'salt-for-test',
  }, now);
  ticker = publishFleetTicker('s1', ticker, { ...convoy, audienceGroupId: 'fleet-1' }, now);
  ticker = publishFleetTicker('s1', ticker, { ...warning, audienceGroupId: 'fleet-1' }, now);
  return JSON.parse(JSON.stringify(ticker)) as Record<string, unknown>;
}

const newcomer = { connected: true, role: 'player', fleetGroupId: 'fleet-1', connectionGeneration: 1,
  assignedRoleId: null, replacementRoleId: null, seatId: null, activeConsoleRoleId: null };

beforeEach(() => {
  records = {
    'sessions/s1': { name: 'Table', phase: 'active', currentTurn: 2, fleetPartitionRevision: 1,
      activeVesselIds: ['aegis', 'dione', 'shepherd'], turnPhase: { turn: 2 },
      shipSurvivors: { aegis: 3_000, dione: 20_000, shepherd: 30_000 },
      turnStartAnnouncement: { turn: 2, survivorPopulation: 53_000, formalAnnouncements },
      presidentialElection, pressEnabled: true, pressHolderUid: 'press', pressDispatch, fleetRedAlert,
      fleetTicker: splitTicker(), dradisContactTriggeredAt: now, dradisContactGroupId: 'fleet-1',
      shuttleDockings: [] },
    'sessions/s1/players/press': { connected: true, role: 'player', fleetGroupId: 'fleet-1', connectionGeneration: 1,
      assignedRoleId: null, activeConsoleRoleId: 'press-officer' },
    'sessions/s1/players/crew': { connected: true, role: 'player', fleetGroupId: 'fleet-2', connectionGeneration: 1,
      assignedRoleId: 'shepherd-captain', activeConsoleRoleId: 'shepherd-captain' },
    'sessions/s1/players/newcomer': { ...newcomer },
    'sessions/s1/fleetGroups/fleet-1': { id: 'fleet-1', vesselIds: ['aegis', 'dione'], memberUids: ['press', 'newcomer'] },
    'sessions/s1/fleetGroups/fleet-2': { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['crew'] },
  };
});

it('gives a member held for placement no part\'s ticker stream, dispatches, warning or broadcast reach', async () => {
  const { session } = await read(request('newcomer'));
  const wire = JSON.stringify(session);

  expect(wire).not.toContain('CONVOY SIGHTED');
  expect(wire).not.toContain('RED ALERT');
  expect(wire).not.toContain('AIRSPACE OPEN');
  expect(session.fleetTicker).toEqual(emptyFleetTickerState());
  expect(session.pressDispatch).toEqual({ dispatches: [], revision: 0 });
  expect(session).not.toHaveProperty('fleetRedAlert');
  expect(session.broadcastAudience).toEqual({ vesselIds: [] });
});

it('gives a member held for placement no part\'s announcement, election or contact alarm', async () => {
  const { session } = await read(request('newcomer'));
  const wire = JSON.stringify(session);

  expect(session).not.toHaveProperty('turnStartAnnouncement');
  expect(session).not.toHaveProperty('presidentialElection');
  expect(session).not.toHaveProperty('dradisContactTriggeredAt');
  expect(wire).not.toContain('CURFEW LAW');
  expect(wire).not.toContain('candidate-ada');
});

it('names no reach for a member held for placement even before the stored ticker has its own parts', async () => {
  records['sessions/s1']!.fleetTicker = JSON.parse(JSON.stringify(
    publishFleetTicker('s1', emptyFleetTickerState(), atc, now))) as Record<string, unknown>;
  const { session } = await read(request('newcomer'));

  expect(JSON.stringify(session)).not.toContain('AIRSPACE OPEN');
  expect(session.broadcastAudience).toEqual({ vesselIds: [] });
});

it('gives a late joiner placed with their ship only that ship\'s part', async () => {
  records['sessions/s1/players/newcomer'] = { ...newcomer, fleetGroupId: 'fleet-2', replacementRoleId: 'shepherd-engineer' };
  records['sessions/s1/fleetGroups/fleet-1']!.memberUids = ['press'];
  records['sessions/s1/fleetGroups/fleet-2']!.memberUids = ['crew', 'newcomer'];

  const { session } = await read(request('newcomer'));
  const wire = JSON.stringify(session);
  expect(wire).not.toContain('CONVOY SIGHTED');
  expect(wire).not.toContain('RED ALERT');
  expect(wire).not.toContain('CURFEW LAW');
  expect(session).not.toHaveProperty('dradisContactTriggeredAt');
  expect(session.broadcastAudience).toEqual({ vesselIds: ['shepherd'] });
  expect((session.fleetTicker as { current: { text: string } }).current.text).toBe('AIRSPACE CONTROL // AIRSPACE OPEN');
  expect(session.turnStartAnnouncement).toEqual({ turn: 2, survivorPopulation: 30_000 });
  expect(session.memberSessionScope).toMatchObject({ groupId: 'fleet-2', vesselIds: ['shepherd'] });
});

it('treats a roleless member as an ordinary member once the parts have rejoined', async () => {
  delete records['sessions/s1/fleetGroups/fleet-2'];
  records['sessions/s1/fleetGroups/fleet-1'] = { id: 'fleet-1', vesselIds: ['aegis', 'dione', 'shepherd'],
    memberUids: ['press', 'newcomer', 'crew'] };
  records['sessions/s1/players/crew']!.fleetGroupId = 'fleet-1';
  records['sessions/s1']!.fleetTicker = JSON.parse(JSON.stringify(
    publishFleetTicker('s1', emptyFleetTickerState(), atc, now))) as Record<string, unknown>;

  const { session } = await read(request('newcomer'));
  expect(session).not.toHaveProperty('broadcastAudience');
  expect((session.fleetTicker as { current: { text: string } }).current.text).toBe('AIRSPACE CONTROL // AIRSPACE OPEN');
  expect(session.turnStartAnnouncement).toEqual({ turn: 2, survivorPopulation: 53_000, formalAnnouncements });
});

// S7 (risk review 2): fleet 1 rolled its Deep Nebula dice in the open, so its
// placed crew read each face in the debrief (613-A-parity). A member held for
// placement belongs to no part, so neither the live nor the closed read gives
// them fleet 1's rolls, losses or path.
const nebulaDebrief = {
  type: 'session-debrief', version: 1, source: 'candidate', result: 'success', cause: 'candidate-complete',
  cycle: 4, occurredAt: '2026-12-02T10:00:00.000Z', committedAt: '2026-12-02T10:00:00.000Z',
  outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'O',
    cycle: 4, occurredAt: '2026-12-02T10:00:00.000Z' },
  candidate: { code: 'O', groups: [
    { groupId: 'fleet-1', requirements: [{ id: 'O-requirements', status: 'met' }],
      rolls: [{ id: 'aegis', result: 'success', audience: 'members' },
        { id: 'aegis-die', face: 5, result: 'success', audience: 'members' }],
      losses: [], humanCalls: [],
      path: [{ action: 'nebula-jump', result: 'reached', shipId: 'aegis', fuelSpent: 6, audience: 'members' }] },
  ] },
};

function settledNebulaDebrief(phase: 'debrief' | 'closed') {
  Object.assign(records['sessions/s1']!, { phase, currentTurn: 4, debriefSnapshot: nebulaDebrief,
    gameOutcome: nebulaDebrief.outcome });
  records['sessions/s1/players/xo'] = { connected: true, role: 'player', fleetGroupId: 'fleet-1',
    connectionGeneration: 1, assignedRoleId: 'aegis-xo', activeConsoleRoleId: 'aegis-xo' };
  records['sessions/s1/fleetGroups/fleet-1']!.memberUids = ['press', 'newcomer', 'xo'];
}

it('gives a member held for placement none of the holding part\'s die faces in the live debrief', async () => {
  settledNebulaDebrief('debrief');

  const held = (await read(request('newcomer'))).session;
  expect(JSON.stringify(held)).not.toMatch(/aegis-die|"face"|nebula-jump/);

  const placed = (await read(request('xo'))).session;
  expect(placed.debriefSnapshot).toMatchObject({ candidate: { groups: [{
    rolls: [{ id: 'aegis', result: 'success' }, { id: 'aegis-die', face: 5, result: 'success' }] }] } });
});

it('gives a member held for placement none of the holding part\'s die faces after the session closes', async () => {
  settledNebulaDebrief('closed');
  records['sessions/s1/players/newcomer']!.connected = false;
  records['sessions/s1/players/xo']!.connected = false;

  const held = (await read(request('newcomer'))).session;
  expect(JSON.stringify(held)).not.toMatch(/aegis-die|"face"|nebula-jump/);

  const placed = (await read(request('xo'))).session;
  expect(placed.debriefSnapshot).toMatchObject({ candidate: { groups: [{
    rolls: [{ id: 'aegis', result: 'success' }, { id: 'aegis-die', face: 5, result: 'success' }] }] } });
});

// Risk review 5, D5-10: the change cursor digests the reader's own part's
// candidate sites (D5-1), but never for a member held for placement. Otherwise a
// held joiner's cursor would move with the holding part's research, a timing
// signal from a part the holding area keeps them out of (#654).
it('keeps a held joiner\'s change cursor still when the holding part\'s site gains research', async () => {
  const site = (researchIds: string[]) => ({ code: 'N', coordinate: '6798', groupId: 'fleet-1',
    materials: 0, researchIds, ships: {}, reactors: {} });
  records['sessions/s1/serverState/candidates'] = { revision: 3, edition: 'home', sites: { 'fleet-1:6798': site([]) } };
  const held = (await read(request('newcomer'))).session.memberSessionCursor;
  const member = (await read(request('press'))).session.memberSessionCursor;

  records['sessions/s1/serverState/candidates'] = { revision: 4, edition: 'home',
    sites: { 'fleet-1:6798': site(['reactor']) } };

  expect((await read(request('press'))).session.memberSessionCursor).not.toBe(member);
  expect((await read(request('newcomer'))).session.memberSessionCursor).toBe(held);
});
