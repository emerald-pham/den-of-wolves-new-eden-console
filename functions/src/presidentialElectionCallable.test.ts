import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallableRequest } from 'firebase-functions/v2/https';

type Fields = Record<string, unknown>;

const mock = vi.hoisted(() => {
  const documents = new Map<string, Fields>();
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
  const collectionSnapshot = (path: string) => ({
    docs: [...documents.keys()]
      .filter((documentPath) => documentPath.startsWith(`${path}/`) && documentPath.slice(path.length + 1).indexOf('/') === -1)
      .map((documentPath) => snapshot(documentPath)),
  });
  const ref = (path: string) => ({ path, id: path.split('/').at(-1) ?? '' });
  const collection = (path: string) => ({ path, kind: 'collection' as const });
  const get = vi.fn(async (target: { path: string; kind?: string }) =>
    target.kind === 'collection' ? collectionSnapshot(target.path) : snapshot(target.path));
  const set = vi.fn((target: { path: string }, fields: Fields) => {
    documents.set(target.path, { ...fields });
  });
  const update = vi.fn((target: { path: string }, fields: Fields) => {
    documents.set(target.path, { ...(documents.get(target.path) ?? {}), ...fields });
  });
  const runTransaction = vi.fn(async (callback: (tx: unknown) => unknown) =>
    callback({ get, set, update, delete: (target: { path: string }) => documents.delete(target.path) }));
  return { documents, get, set, update, runTransaction, db: { doc: ref, collection, runTransaction } };
});

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mock.db,
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => 'delete-field' },
  Timestamp: { now: () => ({ toMillis: () => Date.now() }) },
}));
vi.mock('firebase-functions/v2', () => ({ setGlobalOptions: vi.fn() }));
vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(readonly code: string, message: string, readonly details?: unknown) { super(message); }
  },
  onCall: (handler: (request: unknown) => unknown) => ({ run: handler }),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: (_schedule: string, handler: (event: unknown) => unknown) => ({ run: handler }),
}));

import { castPresidentialBallot, configurePresidentialElection, resolvePresidentialElection } from './index';

const policy = {
  eligibleVoterUids: ['u2', 'u3', 'u4'],
  votingSystem: 'plurality',
  populationWeighting: 'ship-population',
  openCycle: 2,
  closeCycle: 2,
  vicePresidentEnabled: true,
  campaigning: 'structured',
  supplyUse: 'prohibited',
  campaignInstructions: 'One short statement per candidate. No fleet supplies may be used.',
  tieRule: 'facilitator-choice',
} as const;

function request(data: Record<string, unknown>, uid = 'gm'): CallableRequest<Record<string, unknown>> {
  return { data, auth: { uid } } as CallableRequest<Record<string, unknown>>;
}

function put(path: string, fields: Fields): void {
  mock.documents.set(path, { ...fields });
}

function provision(currentTurn = 2, phase: 'team' | 'coordination' = 'team'): void {
  const startedAt = phase === 'team' ? '2026-10-04T10:30:00.000Z' : '2026-10-04T11:00:00.000Z';
  const endsAt = phase === 'team' ? '2026-10-04T11:00:00.000Z' : '2026-10-04T11:30:00.000Z';
  put('sessions/s1', {
    phase: 'active', currentTurn,
    activeRoleIds: ['dione-president', 'icebreaker-captain', 'shepherd-scientist'],
    shipSurvivors: { dione: 20_000, icebreaker: 50_000, shepherd: 30_000 },
    turnPhase: {
      turn: currentTurn,
      teamPhaseEndsAt: '2026-10-04T11:00:00.000Z',
      openAirspaceEndsAt: '2026-10-04T11:30:00.000Z',
      airspace: { state: phase === 'team' ? 'restricted' : 'lifted', tickerActive: true, pressAccess: phase === 'coordination' },
    },
    turnState: { currentTurn, maxTurn: 6, phase, phaseRevision: 1, startedAt, endsAt },
  });
  put('sessions/s1/players/gm', { uid: 'gm', role: 'gm', connected: true });
  put('sessions/s1/gmInstances/gm-instance', { uid: 'gm', connected: true, lastSeenAt: new Date() });
  put('sessions/s1/players/u2', { uid: 'u2', role: 'player', connected: true, assignedRoleId: 'dione-president' });
  put('sessions/s1/players/u3', { uid: 'u3', role: 'player', connected: true, assignedRoleId: 'icebreaker-captain' });
  put('sessions/s1/players/u4', { uid: 'u4', role: 'player', connected: true, assignedRoleId: 'shepherd-scientist' });
}

beforeEach(() => {
  mock.documents.clear();
  mock.get.mockClear();
  mock.set.mockClear();
  mock.update.mockClear();
  provision();
});

it('configures a complete pre-ballot policy from live roster authority and keeps derived ship mapping private', async () => {
  const result = await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-election',
    expectedRevision: 0, policy,
  }));

  expect(result).toMatchObject({ status: 'committed', state: 'scheduled', revision: 1,
    policy: { eligibleVoterUids: ['u2', 'u3', 'u4'], openCycle: 2, closeCycle: 2,
      votingSystem: 'plurality', populationWeighting: 'ship-population',
      campaigning: 'structured', supplyUse: 'prohibited' } });
  expect(result).not.toHaveProperty('voterShipIds');
  expect(mock.documents.get('sessions/s1/presidentialElections/current')).toMatchObject({
    revision: 1, state: 'scheduled', policy: { voterShipIds: { u2: 'dione', u3: 'icebreaker', u4: 'shepherd' } },
  });
  expect(mock.documents.get('sessions/s1')).toMatchObject({ presidentialElection: { revision: 1, state: 'scheduled' } });
});

it('accepts one eligible private ballot during its configured Team cycles without returning votes', async () => {
  await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-election', expectedRevision: 0,
    policy: { ...policy, openCycle: 2, closeCycle: 3, vicePresidentEnabled: false },
  }));

  const result = await castPresidentialBallot.run(request({
    sessionId: 's1', requestId: 'ballot-u2', expectedRevision: 1, presidentUid: 'u3',
  }, 'u2'));

  expect(result).toMatchObject({ status: 'committed', electionRevision: 1, requestId: 'ballot-u2' });
  expect(result).not.toHaveProperty('presidentUid');
  expect(result).not.toHaveProperty('ballots');
  expect(mock.documents.get('sessions/s1/presidentialElections/current/ballots/u2')).toMatchObject({
    voterUid: 'u2', ballot: { presidentUid: 'u3' },
  });
});

it('calculates a private population-weighted tally after the close cycle and commits the elected offices', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const turnPhase = session.turnPhase as Fields;
  const airspace = turnPhase.airspace as Fields;
  airspace.state = 'lifted';
  airspace.pressAccess = true;
  const turnState = session.turnState as Fields;
  turnState.phase = 'coordination';
  turnState.startedAt = turnPhase.teamPhaseEndsAt;
  turnState.endsAt = turnPhase.openAirspaceEndsAt;
  await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-election', expectedRevision: 0, policy,
  }));
  put('sessions/s1/presidentialElections/current/ballots/u2', { type: 'presidential-election-ballot', sessionId: 's1', voterUid: 'u2', ballot: { presidentUid: 'u3', vicePresidentUid: 'u4' } });
  put('sessions/s1/presidentialElections/current/ballots/u3', { type: 'presidential-election-ballot', sessionId: 's1', voterUid: 'u3', ballot: { presidentUid: 'u3', vicePresidentUid: 'u2' } });
  put('sessions/s1/presidentialElections/current/ballots/u4', { type: 'presidential-election-ballot', sessionId: 's1', voterUid: 'u4', ballot: { presidentUid: 'u2', vicePresidentUid: 'u3' } });
  put('sessions/s1/players/u2', { uid: 'u2', role: 'player', connected: true, displayName: 'President Candidate' });
  put('sessions/s1/players/u3', { uid: 'u3', role: 'player', connected: true, displayName: 'Icebreaker Candidate' });
  put('sessions/s1/players/u4', { uid: 'u4', role: 'player', connected: true, displayName: 'Shepherd Candidate' });

  const result = await resolvePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'resolve-election', expectedRevision: 1,
  }));

  expect(result).toMatchObject({ status: 'committed', state: 'resolved', revision: 2,
    presidentUid: 'u3', vicePresidentUid: 'u2',
    tally: { president: { totalVotes: 3, totalWeight: 100_000, winnerUid: 'u3' } } });
  expect(result).not.toHaveProperty('ballots');
  expect(result).not.toHaveProperty('voterUids');
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    presidentialOffices: { presidentUid: 'u3', vicePresidentUid: 'u2' },
    pendingTeamAnnouncements: [{ kind: 'presidential-election', decidedCycle: 2 }],
  });
  const storedElection = mock.documents.get('sessions/s1/presidentialElections/current');
  expect(storedElection).not.toHaveProperty('pendingPresidentTie');
  expect(storedElection).not.toHaveProperty('pendingVicePresidentTie');
  expect(mock.documents.get('sessions/s1/presidentialElections/current/audit/resolve-election'))
    .toMatchObject({ action: 'resolve', tally: expect.objectContaining({ president: expect.any(Object) }) });
});

it('denies ineligible voters, wrong phases and early tally without writing a ballot or exposing a count', async () => {
  await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-election', expectedRevision: 0,
    policy: { ...policy, openCycle: 2, closeCycle: 3 },
  }));
  await expect(castPresidentialBallot.run(request({
    sessionId: 's1', requestId: 'ineligible-ballot', expectedRevision: 1, presidentUid: 'u3',
  }, 'unknown'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.documents.has('sessions/s1/presidentialElections/current/ballots/unknown')).toBe(false);

  await expect(resolvePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'too-early', expectedRevision: 1,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/presidentialElections/current')).toMatchObject({ state: 'scheduled', revision: 1 });
});

it('rejects stale ballots and changing an already submitted ballot', async () => {
  await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-election', expectedRevision: 0,
    policy: { ...policy, openCycle: 2, closeCycle: 3, vicePresidentEnabled: false },
  }));
  await expect(castPresidentialBallot.run(request({
    sessionId: 's1', requestId: 'stale-ballot', expectedRevision: 0, presidentUid: 'u3',
  }, 'u2'))).rejects.toMatchObject({ code: 'failed-precondition' });

  await castPresidentialBallot.run(request({
    sessionId: 's1', requestId: 'ballot-once', expectedRevision: 1, presidentUid: 'u3',
  }, 'u2'));
  await expect(castPresidentialBallot.run(request({
    sessionId: 's1', requestId: 'ballot-replace', expectedRevision: 1, presidentUid: 'u4',
  }, 'u2'))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.documents.get('sessions/s1/presidentialElections/current/ballots/u2')).toMatchObject({ ballot: { presidentUid: 'u3' } });
});

it('does not finalize at the start of the configured close cycle while Team voting remains open', async () => {
  const session = mock.documents.get('sessions/s1')!;
  const turnPhase = session.turnPhase as Fields;
  turnPhase.teamPhaseEndsAt = '2999-01-01T00:00:00.000Z';
  turnPhase.openAirspaceEndsAt = '2999-01-01T00:30:00.000Z';
  const turnState = session.turnState as Fields;
  turnState.startedAt = '2998-12-31T23:30:00.000Z';
  turnState.endsAt = '2999-01-01T00:00:00.000Z';
  await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-open-close-cycle', expectedRevision: 0,
    policy: { ...policy, vicePresidentEnabled: false },
  }));
  await castPresidentialBallot.run(request({
    sessionId: 's1', requestId: 'ballot-before-close-boundary', expectedRevision: 1, presidentUid: 'u3',
  }, 'u2'));
  const before = JSON.stringify([...mock.documents]);
  mock.set.mockClear();
  mock.update.mockClear();

  await expect(resolvePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'resolve-before-close-boundary', expectedRevision: 1,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });

  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(before);
});

it('resolves a shared top candidate from the distinct VP-ballot runner-up and preserves audited tie handling', async () => {
  provision();
  put('sessions/s1/players/u5', { uid: 'u5', role: 'player', connected: true, assignedRoleId: 'executive-officer' });
  put('sessions/s1/players/u6', { uid: 'u6', role: 'player', connected: true, assignedRoleId: 'quellon-explorer' });
  (mock.documents.get('sessions/s1')!.activeRoleIds as string[]).push('executive-officer', 'quellon-explorer');
  await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-conflicting-offices', expectedRevision: 0,
    policy: { ...policy, populationWeighting: 'equal', eligibleVoterUids: ['u2', 'u3', 'u4', 'u5', 'u6'] },
  }));
  const ballots = [
    ['u2', 'u2', 'u3'], ['u3', 'u2', 'u4'], ['u4', 'u3', 'u2'], ['u5', 'u4', 'u2'], ['u6', 'u5', 'u2'],
  ];
  for (const [voterUid, presidentUid, vicePresidentUid] of ballots) {
    await castPresidentialBallot.run(request({
      sessionId: 's1', requestId: `conflicting-offices-${voterUid}`, expectedRevision: 1, presidentUid, vicePresidentUid,
    }, voterUid));
  }
  const resolutionSession = mock.documents.get('sessions/s1')!;
  const turnPhase = resolutionSession.turnPhase as Fields;
  (turnPhase.airspace as Fields).state = 'lifted';
  (turnPhase.airspace as Fields).pressAccess = true;
  const turnState = resolutionSession.turnState as Fields;
  turnState.phase = 'coordination';
  turnState.startedAt = turnPhase.teamPhaseEndsAt;
  turnState.endsAt = turnPhase.openAirspaceEndsAt;
  const initial = await resolvePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'resolve-conflicting-offices', expectedRevision: 1,
  }));
  const election = mock.documents.get('sessions/s1/presidentialElections/current')!;
  expect(initial).toMatchObject({ status: 'committed', state: 'tie-pending', revision: 2,
    vicePresidentOutcome: 'runner-up-pending', pendingVicePresidentTie: [
      election.candidateIdsByUid && (election.candidateIdsByUid as Fields).u3,
    election.candidateIdsByUid && (election.candidateIdsByUid as Fields).u4,
  ] });
  expect(mock.documents.get('sessions/s1')).not.toHaveProperty('presidentialOffices');
  const beforeInvalidVacancyChoice = JSON.stringify([...mock.documents]);
  mock.set.mockClear();
  mock.update.mockClear();
  await expect(resolvePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'vacate-with-runner-up-tie', expectedRevision: 2,
    confirmVicePresidentVacancy: true,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(beforeInvalidVacancyChoice);

  const resolution = {
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'choose-vp-ballot-runner-up', expectedRevision: 2,
    vicePresidentCandidateId: (election.candidateIdsByUid as Fields).u3,
  };
  mock.set.mockClear();
  mock.update.mockClear();
  const result = await resolvePresidentialElection.run(request(resolution));
  expect(result).toMatchObject({ status: 'committed', state: 'resolved', revision: 3,
    presidentUid: 'u2', vicePresidentUid: 'u3', vicePresidentOutcome: 'runner-up' });
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    presidentialOffices: { presidentUid: 'u2', vicePresidentUid: 'u3' },
    pendingTeamAnnouncements: [{ details: expect.stringMatching(/next eligible.*Vice President ballot/i) }],
  });
  expect(mock.documents.get('sessions/s1/presidentialElections/current/audit/choose-vp-ballot-runner-up'))
    .toMatchObject({ action: 'resolve', offices: { presidentUid: 'u2', vicePresidentUid: 'u3' } });
  expect(result).not.toHaveProperty('ballots');
  expect(result).not.toHaveProperty('voterUids');

  const committedDocuments = JSON.stringify([...mock.documents]);
  const sets = mock.set.mock.calls.length;
  const updates = mock.update.mock.calls.length;
  const replay = await resolvePresidentialElection.run(request(resolution));
  expect(replay).toEqual(result);
  expect(mock.set).toHaveBeenCalledTimes(sets);
  expect(mock.update).toHaveBeenCalledTimes(updates);
  expect(JSON.stringify([...mock.documents])).toBe(committedDocuments);

  const gmInstance = mock.documents.get('sessions/s1/gmInstances/gm-instance')!;
  gmInstance.connected = false;
  const beforeRevokedReplay = JSON.stringify([...mock.documents]);
  mock.set.mockClear(); mock.update.mockClear();
  await expect(resolvePresidentialElection.run(request(resolution))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(beforeRevokedReplay);

  gmInstance.connected = true;
  const session = mock.documents.get('sessions/s1')!;
  session.phase = 'success';
  const beforeTerminalReplay = JSON.stringify([...mock.documents]);
  // #660: the exact retry replays after the game ends and outside the close window, writing nothing.
  await expect(resolvePresidentialElection.run(request(resolution))).resolves.toEqual(result);
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(beforeTerminalReplay);

  session.phase = 'active';
  session.currentTurn = 1;
  session.turnState = { ...(session.turnState as Fields), currentTurn: 1, phase: 'team' };
  session.turnPhase = { ...(session.turnPhase as Fields), turn: 1 };
  const beforeWrongCycleReplay = JSON.stringify([...mock.documents]);
  await expect(resolvePresidentialElection.run(request(resolution))).resolves.toEqual(result);
  expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(beforeWrongCycleReplay);
});

it('does not apply the unique-both runner-up exception when a configured President tie choice matches the unique VP leader', async () => {
  provision();
  put('sessions/s1/players/u5', { uid: 'u5', role: 'player', connected: true, assignedRoleId: 'executive-officer' });
  put('sessions/s1/players/u6', { uid: 'u6', role: 'player', connected: true, assignedRoleId: 'quellon-explorer' });
  (mock.documents.get('sessions/s1')!.activeRoleIds as string[]).push('executive-officer', 'quellon-explorer');
  await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-president-tie', expectedRevision: 0,
    policy: { ...policy, populationWeighting: 'equal', eligibleVoterUids: ['u2', 'u3', 'u4', 'u5', 'u6'] },
  }));
  const election = mock.documents.get('sessions/s1/presidentialElections/current')!;
  const candidateIds = election.candidateIdsByUid as Fields;
  const ballots = [
    ['u2', 'u2', 'u3'], ['u3', 'u3', 'u2'], ['u4', 'u2', 'u3'], ['u5', 'u3', 'u2'], ['u6', 'u4', 'u2'],
  ];
  for (const [voterUid, presidentUid, vicePresidentUid] of ballots) {
    await castPresidentialBallot.run(request({
      sessionId: 's1', requestId: `president-tie-${voterUid}`, expectedRevision: 1,
      presidentUid, vicePresidentUid,
    }, voterUid));
  }
  const session = mock.documents.get('sessions/s1')!;
  const turnPhase = session.turnPhase as Fields;
  (turnPhase.airspace as Fields).state = 'lifted';
  (turnPhase.airspace as Fields).pressAccess = true;
  const turnState = session.turnState as Fields;
  turnState.phase = 'coordination';
  turnState.startedAt = turnPhase.teamPhaseEndsAt;
  turnState.endsAt = turnPhase.openAirspaceEndsAt;

  const beforeDeniedTieChoice = JSON.stringify([...mock.documents]);
  mock.set.mockClear();
  mock.update.mockClear();
  await expect(resolvePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'resolve-tie-selecting-vp-leader', expectedRevision: 1,
    presidentCandidateId: candidateIds.u2,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(beforeDeniedTieChoice);

  const result = await resolvePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'resolve-tie-selecting-distinct-president', expectedRevision: 1,
    presidentCandidateId: candidateIds.u3,
  }));
  expect(result).toMatchObject({ status: 'committed', state: 'resolved', revision: 2,
    presidentUid: 'u3', vicePresidentUid: 'u2' });
  expect(result).not.toHaveProperty('vicePresidentOutcome');
  expect(mock.documents.get('sessions/s1')).toMatchObject({
    presidentialOffices: { presidentUid: 'u3', vicePresidentUid: 'u2' },
  });
});

it('checks current membership before ballot replay and preserves a valid retry after revision advances', async () => {
  await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-ballot-replay', expectedRevision: 0,
    policy: { ...policy, vicePresidentEnabled: false },
  }));
  const ballot = { sessionId: 's1', requestId: 'ballot-replay-current-member', expectedRevision: 1, presidentUid: 'u3' };
  await castPresidentialBallot.run(request(ballot, 'u2'));
  const election = mock.documents.get('sessions/s1/presidentialElections/current')!;
  election.revision = 2;
  const replay = await castPresidentialBallot.run(request(ballot, 'u2'));
  expect(replay).toMatchObject({ status: 'committed', electionRevision: 1, requestId: ballot.requestId });

  // #660: the exact retry replays outside the Team window too; only a new ballot is refused.
  const session = mock.documents.get('sessions/s1')!;
  session.turnState = { ...(session.turnState as Fields), phase: 'coordination' };
  const beforeWrongPhaseReplay = JSON.stringify([...mock.documents]);
  mock.set.mockClear();
  mock.update.mockClear();
  await expect(castPresidentialBallot.run(request(ballot, 'u2'))).resolves.toEqual(replay);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(beforeWrongPhaseReplay);

  session.turnState = { ...(session.turnState as Fields), phase: 'team' };

  // A voter whose ship was destroyed after the ballot committed cannot read it back either.
  const player = mock.documents.get('sessions/s1/players/u2')!;
  player.escapeState = { status: 'fled', shipId: 'dione', destructionEventId: 'damage-destroyed-dione', revision: 4 };
  const beforeEscapingReplay = JSON.stringify([...mock.documents]);
  mock.set.mockClear();
  mock.update.mockClear();
  await expect(castPresidentialBallot.run(request(ballot, 'u2'))).rejects.toMatchObject({
    code: 'permission-denied', message: 'Only a current connected player may submit a ballot.',
  });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(beforeEscapingReplay);
  delete player.escapeState;

  player.connected = false;
  player.kickedAt = 'revoked';
  mock.set.mockClear();
  mock.update.mockClear();
  await expect(castPresidentialBallot.run(request(ballot, 'u2'))).rejects.toMatchObject({ code: 'permission-denied' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
});

it.each(['success', 'failure', 'debrief', 'closed'])('rejects new election mutations after %s without any write', async terminalPhase => {
  await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-terminal-election',
    expectedRevision: 0, policy: { ...policy, vicePresidentEnabled: false },
  }));
  put('sessions/s1', { ...mock.documents.get('sessions/s1'), phase: terminalPhase });
  const before = JSON.stringify([...mock.documents]);
  mock.set.mockClear();
  mock.update.mockClear();

  await expect(castPresidentialBallot.run(request({
    sessionId: 's1', requestId: 'terminal-ballot', expectedRevision: 1, presidentUid: 'u3',
  }, 'u2'))).rejects.toMatchObject({ code: 'failed-precondition' });
  await expect(resolvePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'terminal-election-resolution', expectedRevision: 1,
  }))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(before);
});

it('refuses an escaping electorate member as no longer a current player, without writing a ballot', async () => {
  await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-election', expectedRevision: 0,
    policy: { ...policy, openCycle: 2, closeCycle: 3, vicePresidentEnabled: false },
  }));
  put('sessions/s1/players/u2', {
    uid: 'u2', role: 'player', connected: true, assignedRoleId: 'dione-president',
    escapeState: { status: 'fled', shipId: 'dione', destructionEventId: 'damage-destroyed-dione', revision: 4 },
  });

  // A retry cannot succeed, so the refusal stays an authority one rather than a conflict.
  await expect(castPresidentialBallot.run(request({
    sessionId: 's1', requestId: 'escaping-ballot', expectedRevision: 1, presidentUid: 'u3',
  }, 'u2'))).rejects.toMatchObject({
    code: 'permission-denied', message: 'Only a current connected player may submit a ballot.',
  });
  expect(mock.documents.has('sessions/s1/presidentialElections/current/ballots/u2')).toBe(false);
});

it('replays a ballot receipt as the previous release stored it', async () => {
  // Stored by the previous release (main 33e8c2f60) for this exact ballot.
  const previousRelease = {
    reply: { status: 'committed', electionRevision: 1, requestId: 'ballot-previous-release' },
    documents: {
      'sessions/s1/commandReceipts/ballot-previous-release': {
        fingerprint: {
          action: 'cast-presidential-ballot', sessionId: 's1', requestId: 'ballot-previous-release',
          actorUid: 'u2', instanceId: null, expectedRevision: 1,
          payload: { presidentChoice: 'u3', vicePresidentChoice: null },
        },
        result: { status: 'committed', electionRevision: 1, requestId: 'ballot-previous-release' },
        createdAt: 'server-time',
      },
      'sessions/s1/presidentialElections/current/ballots/u2': {
        type: 'presidential-election-ballot', sessionId: 's1', electionRevision: 1, voterUid: 'u2',
        ballot: { presidentUid: 'u3' }, createdAt: 'server-time',
      },
      'sessions/s1/presidentialElections/current/audit/ballot-previous-release': {
        type: 'presidential-election-audit', action: 'ballot', sessionId: 's1',
        requestId: 'ballot-previous-release', actorUid: 'u2', candidateChoices: { presidentUid: 'u3' },
        createdAt: 'server-time',
      },
    } as Record<string, Fields>,
  };
  await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-ballot-replay', expectedRevision: 0,
    policy: { ...policy, vicePresidentEnabled: false },
  }));
  const beforeBallot = new Map([...mock.documents].map(([path, fields]) => [path, structuredClone(fields)]));
  const ballot = { sessionId: 's1', requestId: 'ballot-previous-release', expectedRevision: 1, presidentUid: 'u3' };

  // A ballot committed now stores the same documents.
  await expect(castPresidentialBallot.run(request(ballot, 'u2'))).resolves.toEqual(previousRelease.reply);
  for (const [path, fields] of Object.entries(previousRelease.documents)) {
    expect(mock.documents.get(path)).toEqual(fields);
  }

  mock.documents.clear();
  for (const [path, fields] of beforeBallot) put(path, fields);
  for (const [path, fields] of Object.entries(previousRelease.documents)) put(path, fields);
  const stored = JSON.stringify([...mock.documents]);
  mock.set.mockClear();
  mock.update.mockClear();

  await expect(castPresidentialBallot.run(request(ballot, 'u2'))).resolves.toEqual(previousRelease.reply);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(stored);
});

it('replays a ballot receipt as release 0.5.86 stored it', async () => {
  // Stored by release 0.5.86 (main 55e142ace) through the command-receipt module (#483 spec review 2, a4).
  const release0586 = {
    reply: { status: 'committed', electionRevision: 1, requestId: 'ballot-0586' },
    replay: { status: 'committed', electionRevision: 1, requestId: 'ballot-0586' },
    documents: {
      'sessions/s1/presidentialElections/current/ballots/u2': {
        type: 'presidential-election-ballot', sessionId: 's1', electionRevision: 1, voterUid: 'u2',
        ballot: { presidentUid: 'u3' }, createdAt: 'server-time',
      },
      'sessions/s1/presidentialElections/current/audit/ballot-0586': {
        type: 'presidential-election-audit', action: 'ballot', sessionId: 's1', requestId: 'ballot-0586',
        actorUid: 'u2', candidateChoices: { presidentUid: 'u3' }, createdAt: 'server-time',
      },
      'sessions/s1/commandReceipts/ballot-0586': {
        fingerprint: {
          action: 'cast-presidential-ballot', sessionId: 's1', requestId: 'ballot-0586', actorUid: 'u2',
          instanceId: null, expectedRevision: 1, payload: { presidentChoice: 'u3', vicePresidentChoice: null },
        },
        result: { status: 'committed', electionRevision: 1, requestId: 'ballot-0586' },
        createdAt: 'server-time',
      },
    } as Record<string, Fields>,
  };
  const receiptFamily = /\/(commandReceipts|actionAudits|actionAuditDetails|events|audit|ballots)\//;
  await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-ballot-0586', expectedRevision: 0,
    policy: { ...policy, vicePresidentEnabled: false },
  }));
  // The configuration committed first is not part of the ballot's receipt family.
  const beforeBallot = new Set(mock.documents.keys());
  const inFamily = (path: string) => receiptFamily.test(path) && !beforeBallot.has(path);
  const ballot = { sessionId: 's1', requestId: 'ballot-0586', expectedRevision: 1, presidentUid: 'u3' };

  // A ballot committed now stores the same receipt, ballot and election audit.
  await expect(castPresidentialBallot.run(request(ballot, 'u2'))).resolves.toEqual(release0586.reply);
  expect(Object.fromEntries([...mock.documents].filter(([path]) => inFamily(path)))).toEqual(release0586.documents);

  // The election state the commit opened stays; its receipt family is replaced by 0.5.86's literal.
  const afterCommit = [...mock.documents].filter(([path]) => !inFamily(path));
  mock.documents.clear();
  for (const [path, fields] of afterCommit) put(path, fields);
  for (const [path, fields] of Object.entries(release0586.documents)) put(path, fields);
  const stored = JSON.stringify([...mock.documents]);
  mock.set.mockClear();
  mock.update.mockClear();

  await expect(castPresidentialBallot.run(request(ballot, 'u2'))).resolves.toEqual(release0586.replay);
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(JSON.stringify([...mock.documents])).toBe(stored);
});

it('accepts ballots only from the part of a split fleet that holds the Dione (#649)', async () => {
  await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-election', expectedRevision: 0,
    policy: { ...policy, vicePresidentEnabled: false },
  }));
  Object.assign(mock.documents.get('sessions/s1')!, {
    fleetPartitionRevision: 1, activeVesselIds: ['dione', 'icebreaker', 'shepherd'],
  });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['dione'], memberUids: ['u2'] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['icebreaker', 'shepherd'], memberUids: ['u3', 'u4'] });

  await expect(castPresidentialBallot.run(request({
    sessionId: 's1', requestId: 'ballot-u3', expectedRevision: 1, presidentUid: 'u2',
  }, 'u3'))).rejects.toMatchObject({ code: 'permission-denied', message: expect.stringMatching(/Dione/) });
  expect(mock.documents.has('sessions/s1/presidentialElections/current/ballots/u3')).toBe(false);
  await expect(castPresidentialBallot.run(request({
    sessionId: 's1', requestId: 'ballot-u2', expectedRevision: 1, presidentUid: 'u3',
  }, 'u2'))).resolves.toMatchObject({ status: 'committed' });
});

// #620: while the fleet is split, ballots come only from the part holding the
// Dione (#649). Fixing an electorate with voters in another part asks the
// facilitator first, naming those voters, the way the vacancy decision does.
function splitFleetAcrossDione(): void {
  Object.assign(mock.documents.get('sessions/s1')!, {
    fleetPartitionRevision: 1, activeVesselIds: ['dione', 'icebreaker', 'shepherd'],
  });
  Object.assign(mock.documents.get('sessions/s1/players/u3')!, { displayName: 'Kara' });
  Object.assign(mock.documents.get('sessions/s1/players/u4')!, { displayName: 'Lee' });
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['dione'], memberUids: ['u2'] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['icebreaker', 'shepherd'], memberUids: ['u3', 'u4'] });
}

it('refuses to fix a split-fleet electorate outside the Dione\'s part until the facilitator confirms, naming those voters (#620)', async () => {
  splitFleetAcrossDione();
  const refusal = await configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-split', expectedRevision: 0,
    policy: { ...policy, vicePresidentEnabled: false },
  })).catch((error: unknown) => error) as { code?: string; details?: Record<string, unknown> };

  expect(refusal).toMatchObject({ code: 'failed-precondition',
    details: { resolutionRequired: 'split-electorate' } });
  expect(refusal.details?.explanation).toBe(
    'While the fleet is split, only the part of the fleet with the Dione can vote. Kara (Icebreaker) and Lee ' +
    '(Shepherd) are in another part and cannot vote until the parts rejoin. Nothing is fixed yet: confirm to fix ' +
    'this electorate anyway, or choose voters from the Dione\'s part.');
  expect(mock.documents.has('sessions/s1/presidentialElections/current')).toBe(false);

  await expect(configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-split-confirmed', expectedRevision: 0,
    policy: { ...policy, vicePresidentEnabled: false }, confirmSplitElectorate: true,
  }))).resolves.toMatchObject({ status: 'committed', revision: 1,
    policy: { eligibleVoterUids: ['u2', 'u3', 'u4'] } });
});

it('fixes a split-fleet electorate inside the Dione\'s part without asking (#620)', async () => {
  splitFleetAcrossDione();
  put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['dione', 'icebreaker'], memberUids: ['u2', 'u3'] });
  put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['shepherd'], memberUids: ['u4'] });

  await expect(configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-dione-part', expectedRevision: 0,
    policy: { ...policy, eligibleVoterUids: ['u2', 'u3'], populationWeighting: 'equal', vicePresidentEnabled: false },
  }))).resolves.toMatchObject({ status: 'committed', revision: 1 });
});

// #620 review-2 S2: the split-electorate check reads the fleet's parts, but only after the
// caller is admitted as the facilitator. A stranger hears the facilitator refusal, never
// whether the fleet's partition record is malformed; the facilitator still fails closed.
it('refuses a non-facilitator before reading a malformed fleet partition (#620)', async () => {
  Object.assign(mock.documents.get('sessions/s1')!, { fleetPartitionRevision: 'corrupt' });
  const configure = (uid: string, requestId: string) => configurePresidentialElection.run(request({
    sessionId: 's1', instanceId: 'gm-instance', requestId, expectedRevision: 0,
    policy: { ...policy, vicePresidentEnabled: false },
  }, uid));

  const stranger = await configure('u2', 'configure-stranger').catch((error: unknown) => error) as Error;
  expect(stranger.message).toBe('An active facilitator instance is required for this election decision.');
  await expect(configure('gm', 'configure-corrupt'))
    .rejects.toMatchObject({ code: 'failed-precondition', message: 'Fleet partition authority is malformed.' });
  expect(mock.documents.has('sessions/s1/presidentialElections/current')).toBe(false);
});

describe('election callables admit the voter, part and facilitator before the pause or phase, and replay first (#660)', () => {
  const pause = { type: 'pursuit-emergency-window', status: 'awaiting-gm-decision', cycle: 2, openedAt: '2026-09-06T12:00:00.000Z' };
  const closed: ReadonlyArray<readonly [string, () => void]> = [
    ['a pursuit emergency pause', () => { mock.documents.get('sessions/s1')!.pursuitEmergencyWindow = pause; }],
    ['Coordination Phase', () => {
      const session = mock.documents.get('sessions/s1')!;
      session.turnState = { ...(session.turnState as Fields), phase: 'coordination' };
    }],
    ['endgame evaluation', () => { mock.documents.get('sessions/s1')!.phase = 'failure'; }],
  ];
  async function configure(): Promise<void> {
    await configurePresidentialElection.run(request({
      sessionId: 's1', instanceId: 'gm-instance', requestId: 'configure-election', expectedRevision: 0,
      policy: { ...policy, vicePresidentEnabled: false },
    }));
  }
  const ballotPaths = () => [...mock.documents.keys()].filter((path) => path.includes('/ballots/'));

  it.each(closed)('refuses a player outside the configured electorate for the electorate during %s', async (_label, close) => {
    await configure();
    put('sessions/s1/players/u5', { uid: 'u5', role: 'player', connected: true, assignedRoleId: 'shepherd-scientist' });
    close();
    await expect(castPresidentialBallot.run(request({
      sessionId: 's1', requestId: 'ballot-u5', expectedRevision: 1, presidentUid: 'u3',
    }, 'u5'))).rejects.toMatchObject({ code: 'permission-denied', message: 'You are not in the configured electorate.' });
    expect(ballotPaths()).toEqual([]);
  });

  it.each(closed)('refuses a voter outside the Dione\'s part of a split fleet for the part during %s', async (_label, close) => {
    await configure();
    Object.assign(mock.documents.get('sessions/s1')!, {
      fleetPartitionRevision: 1, activeVesselIds: ['dione', 'icebreaker', 'shepherd'],
    });
    put('sessions/s1/fleetGroups/fleet-1', { id: 'fleet-1', vesselIds: ['dione'], memberUids: ['u2'] });
    put('sessions/s1/fleetGroups/fleet-2', { id: 'fleet-2', vesselIds: ['icebreaker', 'shepherd'], memberUids: ['u3', 'u4'] });
    close();
    await expect(castPresidentialBallot.run(request({
      sessionId: 's1', requestId: 'ballot-u3', expectedRevision: 1, presidentUid: 'u2',
    }, 'u3'))).rejects.toMatchObject({
      code: 'permission-denied', message: 'While the fleet is split, ballots are cast only in the part of the fleet with the Dione.',
    });
    expect(ballotPaths()).toEqual([]);
  });

  it.each(closed)('replays a voter\'s exact retry of a committed ballot during %s, and refuses a new one', async (_label, close) => {
    await configure();
    const ballot = { sessionId: 's1', requestId: 'ballot-u2', expectedRevision: 1, presidentUid: 'u3' };
    const committed = await castPresidentialBallot.run(request(ballot, 'u2'));
    expect(committed).toMatchObject({ status: 'committed', electionRevision: 1, requestId: 'ballot-u2' });
    close();
    const before = JSON.stringify([...mock.documents]);
    mock.set.mockClear();
    mock.update.mockClear();
    await expect(castPresidentialBallot.run(request(ballot, 'u2'))).resolves.toEqual(committed);
    await expect(castPresidentialBallot.run(request({ ...ballot, requestId: 'ballot-u3' }, 'u3')))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(JSON.stringify([...mock.documents])).toBe(before);
  });

  it.each(closed)('refuses a player resolving the election for the facilitator path during %s', async (_label, close) => {
    await configure();
    close();
    await expect(resolvePresidentialElection.run(request({
      sessionId: 's1', instanceId: 'gm-instance', requestId: 'player-resolve', expectedRevision: 1,
    }, 'u2'))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.documents.get('sessions/s1/presidentialElections/current')).toMatchObject({ state: 'scheduled', revision: 1 });
  });

  it.each(closed.filter(([label]) => label !== 'Coordination Phase'))(
    'replays the facilitator\'s exact retry of a committed resolution during %s', async (_label, close) => {
      // After the close cycle's Team window, as the tally test above sets it.
      const session = mock.documents.get('sessions/s1')!;
      const turnPhase = session.turnPhase as Fields;
      Object.assign(turnPhase.airspace as Fields, { state: 'lifted', pressAccess: true });
      Object.assign(session.turnState as Fields, {
        phase: 'coordination', startedAt: turnPhase.teamPhaseEndsAt, endsAt: turnPhase.openAirspaceEndsAt,
      });
      await configure();
      put('sessions/s1/presidentialElections/current/ballots/u2', { type: 'presidential-election-ballot', sessionId: 's1', voterUid: 'u2', ballot: { presidentUid: 'u3' } });
      put('sessions/s1/presidentialElections/current/ballots/u3', { type: 'presidential-election-ballot', sessionId: 's1', voterUid: 'u3', ballot: { presidentUid: 'u3' } });
      const resolution = { sessionId: 's1', instanceId: 'gm-instance', requestId: 'resolve-election', expectedRevision: 1 };
      const committed = await resolvePresidentialElection.run(request(resolution));
      expect(committed).toMatchObject({ status: 'committed', state: 'resolved', presidentUid: 'u3' });
      close();
      const before = JSON.stringify([...mock.documents]);
      mock.set.mockClear();
      mock.update.mockClear();
      await expect(resolvePresidentialElection.run(request(resolution))).resolves.toEqual(committed);
      expect(mock.set).not.toHaveBeenCalled();
      expect(mock.update).not.toHaveBeenCalled();
      expect(JSON.stringify([...mock.documents])).toBe(before);
    });

  // #660 round 2 (review SF1): after the close cycle's Team window, with ballots cast, only the
  // live-game and pause check refuses the facilitator's fresh resolution, with its own line.
  it.each(closed.filter(([label]) => label !== 'Coordination Phase').map(([label, close]) => [label, close,
    label === 'endgame evaluation' ? /^Gameplay actions are unavailable during endgame evaluation/ : /^Gameplay is paused/,
  ] as const))('refuses the facilitator\'s fresh resolution during %s, writing nothing', async (_label, close, line) => {
    const session = mock.documents.get('sessions/s1')!;
    const turnPhase = session.turnPhase as Fields;
    Object.assign(turnPhase.airspace as Fields, { state: 'lifted', pressAccess: true });
    Object.assign(session.turnState as Fields, {
      phase: 'coordination', startedAt: turnPhase.teamPhaseEndsAt, endsAt: turnPhase.openAirspaceEndsAt,
    });
    await configure();
    put('sessions/s1/presidentialElections/current/ballots/u2', { type: 'presidential-election-ballot', sessionId: 's1', voterUid: 'u2', ballot: { presidentUid: 'u3' } });
    put('sessions/s1/presidentialElections/current/ballots/u3', { type: 'presidential-election-ballot', sessionId: 's1', voterUid: 'u3', ballot: { presidentUid: 'u3' } });
    close();
    const before = JSON.stringify([...mock.documents]);
    mock.set.mockClear();
    mock.update.mockClear();
    await expect(resolvePresidentialElection.run(request({
      sessionId: 's1', instanceId: 'gm-instance', requestId: 'resolve-fresh', expectedRevision: 1,
    }))).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringMatching(line) });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(JSON.stringify([...mock.documents])).toBe(before);
  });
});
