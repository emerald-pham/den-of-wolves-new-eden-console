import { beforeEach, expect, it, vi } from 'vitest';
import type { DocumentSnapshot, Firestore } from 'firebase-admin/firestore';
import { createCurrentMemberSessionReader } from './memberSessionCallable';

// While the fleet is split, players may not communicate between its parts
// (Facilitator's Guide, split fleet; ticket 649). The rules are silent on the
// turn-start announcement and the election, so the fail-closed readings are:
// the President's formal announcements and the election belong to the part
// holding the Dione, and each part hears its own survivor total.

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

const formalAnnouncements = [
  { id: 'law-1', kind: 'binding-resolution', title: 'CURFEW LAW', details: 'All decks observe curfew.', decidedCycle: 1 },
  { id: 'election-1', kind: 'presidential-election', title: 'NEW PRESIDENT', details: 'Ada takes office.', decidedCycle: 1 },
];
const presidentialElection = {
  type: 'presidential-election', revision: 1, state: 'open',
  policy: { votingSystem: 'plurality', populationWeighting: 'equal', openCycle: 2, closeCycle: 2,
    vicePresidentEnabled: false, campaigning: 'open', supplyUse: 'prohibited',
    campaignInstructions: 'One short statement each.', tieRule: 'facilitator-choice' },
  candidates: [{ id: 'candidate-ada', displayName: 'Ada' }, { id: 'candidate-bo', displayName: 'Bo' }],
  tally: { president: { totalVotes: 1, totalWeight: 1, scores: { 'candidate-ada': 1 }, tiedCandidateIds: [] } },
};
const presidentialOffices = { electionId: 'current', revision: 1, presidentUid: 'alpha',
  presidentCandidateId: 'candidate-ada', presidentDisplayName: 'Ada', decidedCycle: 1 };

function splitInto(groups: Readonly<Record<string, { vesselIds: string[]; memberUids: string[] }>>) {
  for (const key of Object.keys(records)) if (key.includes('/fleetGroups/')) delete records[key];
  for (const [id, group] of Object.entries(groups)) records[`sessions/s1/fleetGroups/${id}`] = { id, ...group };
}

beforeEach(() => {
  records = {
    'sessions/s1': { name: 'Table', phase: 'active', currentTurn: 2, fleetPartitionRevision: 1,
      activeVesselIds: ['aegis', 'dione', 'shepherd', 'quellon'],
      shipSurvivors: { aegis: 3_000, dione: 20_000, shepherd: 30_000, quellon: 40_000 },
      turnStartAnnouncement: { turn: 2, survivorPopulation: 93_042, formalAnnouncements },
      presidentialElection, presidentialOffices, presidentialOfficeOwnerUid: 'alpha',
      turnPhase: { turn: 2 }, shuttleDockings: [] },
    'sessions/s1/players/alpha': { connected: true, role: 'player', fleetGroupId: 'fleet-1', connectionGeneration: 1,
      assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral' },
    'sessions/s1/players/bravo': { connected: true, role: 'player', fleetGroupId: 'fleet-2', connectionGeneration: 1,
      assignedRoleId: 'shepherd-captain', activeConsoleRoleId: 'shepherd-captain' },
  };
  splitInto({
    'fleet-1': { vesselIds: ['aegis', 'dione'], memberUids: ['alpha'] },
    'fleet-2': { vesselIds: ['shepherd', 'quellon'], memberUids: ['bravo'] },
  });
});

it('gives a part without the Dione no formal announcement and only its own survivor total', async () => {
  const { session } = await read(request('bravo'));

  expect(JSON.stringify(session)).not.toContain('CURFEW LAW');
  expect(session.turnStartAnnouncement).toEqual({ turn: 2, survivorPopulation: 70_000 });
});

it('gives the part holding the Dione the formal announcements and its own survivor total', async () => {
  const { session } = await read(request('alpha'));

  expect(session.turnStartAnnouncement).toEqual({ turn: 2, survivorPopulation: 23_000, formalAnnouncements });
});

it('gives a part without the Dione no announcement when it carried only formal announcements', async () => {
  records['sessions/s1']!.turnStartAnnouncement = { turn: 2, survivorPopulation: 93_042, formalAnnouncements, formalOnly: true };

  expect((await read(request('bravo'))).session).not.toHaveProperty('turnStartAnnouncement');
  expect((await read(request('alpha'))).session.turnStartAnnouncement).toMatchObject({ formalOnly: true, formalAnnouncements });
});

it('limits the election and the office holders to the part holding the Dione', async () => {
  const away = (await read(request('bravo'))).session;
  expect(away).not.toHaveProperty('presidentialElection');
  expect(away).not.toHaveProperty('presidentialOffices');
  expect(away).not.toHaveProperty('currentMemberBallotSubmitted');
  expect(JSON.stringify(away)).not.toContain('candidate-ada');

  const home = (await read(request('alpha'))).session;
  expect(home).toMatchObject({ presidentialElection: { state: 'open', tally: { president: { totalVotes: 1 } } },
    presidentialOffices: { presidentDisplayName: 'Ada' }, currentMemberIsPresident: true });
});

it('keeps the fleet-wide announcement and election once the parts have rejoined', async () => {
  splitInto({ 'fleet-1': { vesselIds: ['aegis', 'dione', 'shepherd', 'quellon'], memberUids: ['alpha', 'bravo'] } });
  records['sessions/s1/players/bravo']!.fleetGroupId = 'fleet-1';

  const { session } = await read(request('bravo'));
  expect(session.turnStartAnnouncement).toEqual({ turn: 2, survivorPopulation: 93_042, formalAnnouncements });
  expect(session).toMatchObject({ presidentialElection: { state: 'open' }, presidentialOffices: { presidentDisplayName: 'Ada' } });
});

it('gives a member who joined mid-split and holds no role no ship of the initial group', async () => {
  records['sessions/s1/players/newcomer'] = { connected: true, role: 'player', fleetGroupId: 'fleet-1',
    connectionGeneration: 1, assignedRoleId: null, replacementRoleId: null, seatId: null, activeConsoleRoleId: null };
  records['sessions/s1/fleetGroups/fleet-1']!.memberUids = ['alpha', 'newcomer'];

  const { session } = await read(request('newcomer'));
  expect(session.shipSurvivors).toEqual({});
  expect(session.memberSessionScope).toMatchObject({ groupId: 'fleet-1', vesselIds: [] });
});
