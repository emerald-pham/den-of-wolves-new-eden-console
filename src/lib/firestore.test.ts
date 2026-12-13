import { expect, it, vi } from 'vitest';
import { recommendedRoleIds } from '@/data/rolePresets';
import { activeFleetShipIds } from '@/data/roles';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, SessionEvent } from '@/types/game';
import { projectShipState } from './shipStateProjection';
import { REPLACEMENT_ROLE_CATALOG, replacementRoleAvailableForSession } from '@/data/replacementRoles';
import { MAINTENANCE_EVENT_ACTIONS as CLIENT_MAINTENANCE_EVENT_ACTIONS, MAINTENANCE_EVENT_RESULT_STEPS as CLIENT_MAINTENANCE_EVENT_RESULT_STEPS } from './maintenanceEvent';
import { MAINTENANCE_EVENT_ACTIONS as SERVER_MAINTENANCE_EVENT_ACTIONS, MAINTENANCE_EVENT_RESULT_STEPS as SERVER_MAINTENANCE_EVENT_RESULT_STEPS } from '../../functions/src/maintenanceEvent';
import { firstTurnWolfAttackComposition } from '../../functions/src/wolfAttackComposition';
import { resolveWolfTargeting } from '../../functions/src/wolfCombatMath';
import { cycleOneShuttleFuelled } from '../../functions/src/shuttleFuel';
import { initialShuttleDockingsForRoles } from '../../functions/src/shuttlecraft';
import { recommendedRoleIds as serverRecommendedRoleIds } from '../../functions/src/roleConfiguration';

vi.mock('firebase/firestore', () => ({
  collection: vi.fn(),
  connectFirestoreEmulator: vi.fn(),
  doc: vi.fn(),
  getDocFromServer: vi.fn(),
  getFirestore: vi.fn(),
  onSnapshot: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  Timestamp: class MockTimestamp {
    constructor(
      private readonly seconds: number,
      private readonly nanoseconds: number,
    ) {}

    toDate() {
      return new Date(this.seconds * 1_000 + this.nanoseconds / 1_000_000);
    }
  },
}));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn() }));
vi.mock('./firebase', () => ({ app: vi.fn(), functions: vi.fn() }));
vi.mock('./firebaseConfig', () => ({
  emulatorPorts: { firestore: 8080 },
  useEmulators: false,
}));

const {
  acceptCallableSessionAuthority,
  sessionFrom,
  sessionSnapshotAuthorityFor,
  subscribeGmInstances,
  subscribeConnectedPlayers,
  subscribeSessionPlayers,
  subscribeShuttleDeparture,
  subscribeIntelligenceInvestigation,
  subscribeHummingbirdHarvest,
  subscribeDamageDraws,
  subscribeLoyaltyCensus,
  subscribeGmArrestPosseCalculation,
  subscribeGmMissionStartSnapshots,
  subscribeGmActionAuditDetails,
  subscribeGmWolfActionReceipt,
  subscribeGmWolfSuspicionHistory,
  subscribeGmWolfHackingAlerts,
  subscribeGmPdfNewsRelayAudits,
  subscribePlayerHackingNotices,
  subscribeGmWolfClueDisclosure,
  subscribeGmWolfCultIntelligence,
  subscribeGmWolfAttackPreparation,
  subscribeGmWolfAttackState,
  subscribeGmWolfAttackWindow,
  subscribeGmWolfAssignment,
  subscribeGmFacilitatorRuleCall,
  subscribeGmZealotryResponse,
  subscribeGmCivilUnrestResolution,
  subscribeGmCrisisState,
  subscribeSessionEvents,
  subscribeSessionState,
} = await import('./firestore');
const { doc, getDocFromServer, onSnapshot, Timestamp: FirestoreTimestamp, where } =
  await import('firebase/firestore');
const { httpsCallable } = await import('firebase/functions');

it('does not invent foreign resources or Press docking from a current member session scope', () => {
  const value = sessionFrom('scoped', {
    ...sessionData(12), activeVesselIds: ['aegis', 'shepherd'],
    memberSessionScope: { groupId: 'fleet-2', vesselIds: ['shepherd'], craftIds: ['endeavour'] },
    shuttleDockings: [{ shuttleId: 'endeavour', shipId: 'shepherd', dockedAt: 'SESSION START' }],
    shuttleVisitLog: [], shipResources: { shepherd: { fuel: 3 } },
  });
  expect(Object.keys(value.shipResources ?? {})).toEqual(['shepherd']);
  expect(value.shuttleDockings?.map(entry => entry.shuttleId)).toEqual(['endeavour']);
  expect(value.updatedAt).toBe('2026-01-01T00:00:00.000Z');
  const dione = sessionFrom('scoped-dione', {
    ...sessionData(12), activeRoleIds: ['dione-captain', 'shepherd-captain'],
    memberSessionScope: { groupId: 'fleet-2', vesselIds: ['dione'], craftIds: ['endeavour'] },
    shuttleDockings: [{ shuttleId: 'endeavour', shipId: 'dione', dockedAt: 'SESSION START' }],
    shuttleVisitLog: [],
  });
  expect(dione.shuttleDockings?.map(entry => entry.shuttleId)).toEqual(['endeavour']);
});

it('keeps a lost Nebula ship\'s own face from the member read, and drops a malformed or secret-bearing one (#613)', () => {
  const read = (currentMemberNebulaLoss: unknown) =>
    sessionFrom('nebula-loss', { ...sessionData(12), currentMemberNebulaLoss }).currentMemberNebulaLoss;

  expect(read({ shipId: 'aegis', face: 2, edition: 'home' })).toEqual({ shipId: 'aegis', face: 2, edition: 'home' });
  expect(read({ shipId: 'aegis', face: 5, edition: 'deluxe' })).toEqual({ shipId: 'aegis', face: 5, edition: 'deluxe' });
  for (const malformed of [
    { shipId: 'aegis', face: 7, edition: 'home' }, { shipId: 'aegis', face: 0, edition: 'home' },
    { shipId: 'aegis', face: 2, edition: 'tabletop' }, { face: 2, edition: 'home' },
    { shipId: 'aegis', face: 2, edition: 'home', total: 5 }, 'aegis:2', undefined,
  ]) expect(read(malformed)).toBeUndefined();
});

it('keeps a lost Nebula ship\'s own face through the scoped member read\'s local projection (#613 left behind)', () => {
  // Every real member read carries its scope, and the client projects it again; the server added the face after
  // its own projection, so the local projection must not drop it.
  const value = sessionFrom('nebula-loss-scoped', {
    ...sessionData(12), activeRoleIds: ['capybara-recycler'],
    memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis', 'capybara'], craftIds: [] },
    shipActionClosures: { capybara: { reason: 'lost-in-nebula', cycle: 4, populationLost: 18500 } },
    currentMemberNebulaLoss: { shipId: 'capybara', face: 3, edition: 'home' },
  });

  expect(value.currentMemberNebulaLoss).toEqual({ shipId: 'capybara', face: 3, edition: 'home' });
  expect(sessionFrom('nebula-loss-scoped-secret', {
    ...sessionData(12), memberSessionScope: { groupId: 'fleet-1', vesselIds: ['capybara'], craftIds: [] },
    currentMemberNebulaLoss: { shipId: 'capybara', face: 3, edition: 'home', total: 5 },
  }).currentMemberNebulaLoss).toBeUndefined();
});

it('hydrates the elected President’s capped crisis-award status from the member projection', () => {
  const value = sessionFrom('president-crisis-award', {
    ...sessionData(8), phase: 'active', currentTurn: 2,
    memberSessionScope: { groupId: 'fleet-2', vesselIds: ['shepherd'], craftIds: [] },
    currentMemberIsPresident: true,
    presidentialOffices: { electionId: 'current', revision: 2,
      presidentCandidateId: 'candidate-amber', presidentDisplayName: 'Candidate A', decidedCycle: 2 },
    politicalCapital: { revision: 8, balance: 8, entries: [] },
    resolvedCrisisOutcome: { crisisId: 'crisis-1', revision: 4, title: 'Approaching Vessel',
      capitalApplied: false, capitalDelta: 0 },
  });
  expect(value.resolvedCrisisOutcome).toEqual({ crisisId: 'crisis-1', revision: 4,
    title: 'Approaching Vessel', capitalApplied: false, capitalDelta: 0 });
  expect(value.presidentialOffices).not.toHaveProperty('presidentUid');
});

it('hydrates the explicit vacant Vice President office marker from a member projection', () => {
  const value = sessionFrom('vp-office-vacancy', {
    ...sessionData(8), phase: 'active', currentTurn: 3,
    memberSessionScope: { groupId: 'fleet-2', vesselIds: ['shepherd'], craftIds: [] },
    currentMemberIsPresident: false,
    presidentialElection: { type: 'presidential-election', revision: 4, state: 'resolved',
      policy: { votingSystem: 'plurality', populationWeighting: 'equal', openCycle: 2, closeCycle: 2,
        vicePresidentEnabled: true, campaigning: 'prohibited', supplyUse: 'prohibited',
        campaignInstructions: 'No supplies.', tieRule: 'facilitator-choice' },
      candidates: [{ id: 'candidate-amber', displayName: 'Candidate A' },
        { id: 'candidate-cyan', displayName: 'Candidate B' }],
      presidentCandidateId: 'candidate-amber',
      tally: { president: { totalVotes: 3, totalWeight: 3, scores: { 'candidate-amber': 2, 'candidate-cyan': 1 },
        tiedCandidateIds: [], winnerId: 'candidate-amber' },
      vicePresident: { totalVotes: 3, totalWeight: 3, scores: { 'candidate-amber': 2, 'candidate-cyan': 1 },
        tiedCandidateIds: [], winnerId: 'candidate-amber' } },
      vicePresidentOutcome: 'vacant', decidedCycle: 3 },
    presidentialOffices: { electionId: 'current', revision: 4,
      presidentCandidateId: 'candidate-amber', presidentDisplayName: 'Candidate A',
      vicePresidentVacant: true, decidedCycle: 3 },
  });
  expect(value.presidentialElection).toMatchObject({ vicePresidentOutcome: 'vacant',
    presidentCandidateId: 'candidate-amber' });
  expect(value.presidentialOffices).toMatchObject({ electionId: 'current', revision: 4,
    presidentCandidateId: 'candidate-amber', vicePresidentVacant: true, decidedCycle: 3 });
  expect(value.presidentialOffices).not.toHaveProperty('vicePresidentCandidateId');
});

it('hydrates the public VP-ballot runner-up explanation for every member view', () => {
  const value = sessionFrom('vp-office-runner-up', {
    ...sessionData(8), phase: 'active', currentTurn: 3,
    memberSessionScope: { groupId: 'fleet-2', vesselIds: ['shepherd'], craftIds: [] },
    currentMemberIsPresident: false,
    presidentialElection: { type: 'presidential-election', revision: 4, state: 'resolved',
      policy: { votingSystem: 'plurality', populationWeighting: 'equal', openCycle: 2, closeCycle: 2,
        vicePresidentEnabled: true, campaigning: 'prohibited', supplyUse: 'prohibited',
        campaignInstructions: 'No supplies.', tieRule: 'facilitator-choice' },
      candidates: [{ id: 'candidate-amber', displayName: 'Candidate A' },
        { id: 'candidate-cyan', displayName: 'Candidate B' }],
      presidentCandidateId: 'candidate-amber', vicePresidentCandidateId: 'candidate-cyan',
      tally: { president: { totalVotes: 3, totalWeight: 3, scores: { 'candidate-amber': 2, 'candidate-cyan': 1 },
        tiedCandidateIds: [], winnerId: 'candidate-amber' },
      vicePresident: { totalVotes: 3, totalWeight: 3, scores: { 'candidate-amber': 2, 'candidate-cyan': 1 },
        tiedCandidateIds: [], winnerId: 'candidate-amber' } },
      vicePresidentOutcome: 'runner-up', decidedCycle: 3 },
  });
  expect(value.presidentialElection).toMatchObject({ vicePresidentOutcome: 'runner-up',
    presidentCandidateId: 'candidate-amber', vicePresidentCandidateId: 'candidate-cyan' });
});

it('hydrates the entitled independent SNN docking and visits without foreign vessel maps or invented transit docks', () => {
  const snn = { shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer', ownerUid: 'press', holderUid: 'press', revision: 0 };
  const source = { ...sessionData(8), activeVesselIds: ['aegis', 'icebreaker'],
    memberSessionScope: { groupId: 'fleet-1', vesselIds: [], craftIds: ['snn-press-shuttle'] },
    shipResources: {}, shuttleControl: { 'snn-press-shuttle': snn },
    shuttleDockings: [{ shuttleId: 'snn-press-shuttle', shipId: 'icebreaker', dockedAt: '2026-10-03T12:00:00.000Z' }],
    shuttleVisitLog: [{ id: 'snn-own-visit', shuttleId: 'snn-press-shuttle', shipId: 'icebreaker', action: 'docked', occurredAt: '2026-10-03T12:00:00.000Z' }] };
  const docked = sessionFrom('independent-press', source);
  expect(docked.shuttleDockings).toEqual(source.shuttleDockings);
  expect(docked.shuttleVisitLog).toEqual(source.shuttleVisitLog);
  expect(docked.shuttleControl).toEqual(source.shuttleControl);
  expect(docked.shipResources).toEqual({});
  expect(sessionFrom('independent-press', { ...source, shuttleDockings: [], shuttleVisitLog: [] }).shuttleDockings).toEqual([]);
});

it('carries the current fleet partition revision through member hydration for real navigation commands', () => {
  const value = sessionFrom('partition-current', { ...sessionData(8), fleetPartitionRevision: 7,
    memberSessionScope: { groupId: 'fleet-2', vesselIds: ['shepherd'], craftIds: [] }, shuttleDockings: [], shuttleVisitLog: [] });
  expect((value as GameSession & { fleetPartitionRevision?: number }).fleetPartitionRevision).toBe(7);
});

it('uses the current member read feed without subscribing to a raw session root', async () => {
  const paths: string[] = [];
  vi.mocked(doc).mockImplementation(((_db: unknown, path: string) => { paths.push(path); return { path }; }) as never);
  vi.mocked(onSnapshot).mockImplementation(() => vi.fn());
  const call = vi.fn().mockResolvedValue({ data: {
    type: 'current-member-session', sessionId: 'member-feed', actorUid: 'u1', groupId: 'fleet-1',
    connectionGeneration: 1, assignedRoleId: null, activeConsoleRoleId: null,
    session: { ...sessionData(8), memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: [] },
      shuttleDockings: [], shuttleVisitLog: [] },
  } });
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const onSession = vi.fn();
  const stop = subscribeSessionState('member-feed', 'u1', {
    sessionReadAudience: 'member', onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });
  await vi.waitFor(() => expect(onSession).toHaveBeenCalled());
  expect(call).toHaveBeenCalledWith({ sessionId: 'member-feed' });
  expect(paths).not.toContain('sessions/member-feed');
  stop();
});

it('hydrates the bounded Philia repair receipt through the member wire parser', () => {
  const philiaRepairs = { cycle: 2, revision: 3, hosts: [], totalHostsUsed: 2 };
  const value = sessionFrom('member-philia', { ...sessionData(12),
    memberSessionScope: { groupId: 'fleet-2', vesselIds: ['dione'], craftIds: ['philia'] },
    shuttleDockings: [{ shuttleId: 'philia', shipId: 'dione', dockedAt: 'now' }], shuttleVisitLog: [], philiaRepairs,
  });
  expect(value.philiaRepairs).toEqual(philiaRepairs);
});

it('hydrates bounded craft histories without resetting usage or inventing foreign hosts', () => {
  const repairs = { cycle: 2, revision: 3, hosts: [], totalHostsUsed: 2 };
  const used = { cycle: 2, revision: 1, redacted: true };
  const value = sessionFrom('member-history', { ...sessionData(12), currentTurn: 2,
    memberSessionScope: { groupId: 'fleet-2', vesselIds: ['shepherd','gorgoneion','warrior'], craftIds: ['blacksmith','macaw','chacau','ally','wobbly'] },
    shuttleDockings: [], shuttleVisitLog: [], blacksmithRepairs: repairs, macawRepairs: repairs, chacauRepairs: repairs, allyRepairs: repairs,
    gorgoneionRepairDrones: used, warriorRepairDrones: used, serviceShuttleRecharges: { wobbly: used },
  });
  for (const field of ['blacksmithRepairs','macawRepairs','chacauRepairs','allyRepairs'] as const) expect(value[field]).toEqual(repairs);
  for (const field of ['gorgoneionRepairDrones','warriorRepairDrones'] as const) {
    expect(value[field]).toEqual(used);
  }
  expect(value.serviceShuttleRecharges?.wobbly).toEqual(used);
});

it('rejects an old group response after the current player moves and accepts the new group read', async () => {
  const listeners = new Map<string, (snapshot: unknown) => void>();
  vi.mocked(doc).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
  vi.mocked(onSnapshot).mockImplementation(((reference: { path?: string }, _options: unknown, callback: (snapshot: unknown) => void) => {
    if (reference?.path) listeners.set(reference.path, callback);return vi.fn();
  }) as never);
  let resolveOld!: (value: unknown) => void;
  const old = new Promise(resolve => { resolveOld = resolve; });
  const reply = (groupId: string, generation: number, vessel: string) => ({ data: {
    type: 'current-member-session', sessionId: 'moving-member', actorUid: 'u1', groupId,
    connectionGeneration: generation, assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral',
    session: { ...sessionData(8), activeVesselIds: ['aegis', 'shepherd'],
      memberSessionScope: { groupId, vesselIds: [vessel], craftIds: [] },
      shipResources: { [vessel]: { ore: 0, fuel: generation, food: 0, water: 0, materials: 0, securityTeams: 0 } }, shuttleDockings: [], shuttleVisitLog: [] },
  } });
  const call = vi.fn().mockReturnValueOnce(old).mockResolvedValue(reply('fleet-2', 2, 'shepherd'));
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const onSession = vi.fn();
  const stop = subscribeSessionState('moving-member', 'u1', { sessionReadAudience: 'member',
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn() });
  const player = { connected: true, role: 'player', fleetGroupId: 'fleet-2', connectionGeneration: 2,
    assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral', displayName: 'Crew', joinedAt: '2026-01-01T00:00:00.000Z' };
  listeners.get('sessions/moving-member/players/u1')!({ exists: () => true, metadata: { fromCache: false },
    data: () => player, get: (key: string) => player[key as keyof typeof player] });
  resolveOld(reply('fleet-1', 1, 'aegis'));
  await vi.waitFor(() => expect(onSession).toHaveBeenCalledTimes(1));
  expect(onSession.mock.calls[0]![0].shipResources).toEqual({ shepherd: { ore: 0, fuel: 2, food: 0, water: 0, materials: 0, securityTeams: 0 } });
  stop();
});

it('never hydrates a response for another authenticated actor', async () => {
  vi.mocked(onSnapshot).mockImplementation(() => vi.fn());
  vi.mocked(httpsCallable).mockReturnValue(vi.fn().mockResolvedValue({ data: {
    type: 'current-member-session', sessionId: 'wrong-member', actorUid: 'other', groupId: 'fleet-1',
    session: { ...sessionData(8), memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: [] } },
  } }) as never);
  const onSession = vi.fn(),onError = vi.fn();
  const stop = subscribeSessionState('wrong-member', 'u1', { sessionReadAudience: 'member', onSession,
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError });
  await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  expect(onSession).not.toHaveBeenCalled();stop();
});

it.each(['disconnected', 'missing', 'kicked'] as const)(
  'rejects a pending member reply after the server actor becomes %s and waits for current reconnect', async kind => {
    const sessionId = `revoked-member-${kind}`;
    const listeners = new Map<string, (snapshot: unknown) => void>();
    vi.mocked(doc).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
    vi.mocked(onSnapshot).mockImplementation(((reference: { path?: string }, _options: unknown, callback: (snapshot: unknown) => void) => {
      if (reference?.path) listeners.set(reference.path, callback); return vi.fn();
    }) as never);
    const reply = { data: {
      type: 'current-member-session', sessionId, actorUid: 'u1', groupId: 'fleet-1',
      connectionGeneration: 1, assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer',
      session: { ...sessionData(8), phase: 'active', currentTurn: 1,
        memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: [] }, shuttleDockings: [], shuttleVisitLog: [] },
    } };
    let resolvePending!: (value: unknown) => void;
    const pending = new Promise(resolve => { resolvePending = resolve; });
    const call = vi.fn().mockResolvedValueOnce(reply).mockResolvedValueOnce(reply).mockReturnValueOnce(pending).mockResolvedValue(reply);
    vi.mocked(httpsCallable).mockReturnValue(call as never);
    const onSession = vi.fn(value => useSessionStore.getState().setSession(value));
    const onPlayer = vi.fn(value => useSessionStore.getState().setMe(value));
    const markOffline = () => useSessionStore.setState({ connection: 'offline', sessionSnapshotFreshness: 'cache' });
    const stop = subscribeSessionState(sessionId, 'u1', { sessionReadAudience: 'member', onSession, onPlayer,
      onSessionFreshness: fresh => useSessionStore.setState({ connection: fresh ? 'live' : 'offline', sessionSnapshotFreshness: fresh ? 'server' : 'cache' }),
      onPlayerFreshness: fresh => { if (!fresh) markOffline(); }, onKicked: markOffline, onSeats: vi.fn(), onError: markOffline });
    const actor = { connected: true, role: 'player', fleetGroupId: 'fleet-1', connectionGeneration: 1,
      assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer', displayName: 'Crew', joinedAt: '2026-01-01T00:00:00.000Z' };
    const publish = (exists: boolean, data: Record<string, unknown>) => listeners.get(`sessions/${sessionId}/players/u1`)!(
      { exists: () => exists, metadata: { fromCache: false }, data: () => data, get: (key: string) => data[key] });
    try {
      publish(true, actor);
      await vi.waitFor(() => expect(onSession).toHaveBeenCalledTimes(1));
      publish(true, actor);
      expect(call).toHaveBeenCalledTimes(3);
      publish(kind !== 'missing', { ...actor, connected: kind !== 'disconnected', ...(kind === 'kicked' ? { kickedAt: 'now' } : {}) });
      expect(useSessionStore.getState().connection).toBe('offline');
      resolvePending(reply);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(onSession).toHaveBeenCalledTimes(1);
      expect(call).toHaveBeenCalledTimes(3);
      expect(useSessionStore.getState().sessionSnapshotFreshness).toBe('cache');
      expect(useSessionStore.getState().me?.connected).toBe(false);
      publish(true, actor);
      await vi.waitFor(() => expect(onSession).toHaveBeenCalledTimes(2));
      expect(useSessionStore.getState().connection).toBe('live');
      expect(useSessionStore.getState().me?.connected).toBe(true);
    } finally { stop(); useSessionStore.getState().reset(); }
  });

function mockGmInstanceProjection(instances: readonly Record<string, unknown>[]) {
  vi.mocked(httpsCallable).mockReturnValue((() => Promise.resolve({ data: { instances } })) as never);
}

function sessionData(playerCount: number) {
  return {
    name: 'Table one',
    joinCode: `${4000 + playerCount}`,
    phase: 'lobby',
    currentTurn: 0,
    playerCount,
    activeRoleIds: recommendedRoleIds(playerCount),
    ownerUid: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

it('hydrates only canonical shuttle-control entries from the member session projection', () => {
  const session = sessionFrom('s1', {
    ...sessionData(8),
    shuttleControl: {
      starlight: {
        shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'owner',
        holderUid: 'holder', revision: 2,
      },
      endeavour: {
        shuttleId: 'endeavour', ownerRoleId: 'shepherd-captain', ownerUid: 'owner',
        holderUid: 'holder', revision: 0, forged: true,
      },
      unknown: {
        shuttleId: 'unknown', ownerRoleId: 'admiral', ownerUid: 'owner',
        holderUid: 'holder', revision: 0,
      },
    },
  });
  expect(session.shuttleControl).toEqual({
    starlight: {
      shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'owner',
      holderUid: 'holder', revision: 2,
    },
  });
});

it('hydrates only the privacy-safe pursuit-emergency marker from the member-readable session', () => {
  const valid = sessionFrom('pursuit-window', {
    ...sessionData(8),
    pursuitEmergencyWindow: {
      type: 'pursuit-emergency-window', status: 'offered', cycle: 3,
      openedAt: '2026-09-28T12:00:00.000Z',
    },
  });
  expect(valid.pursuitEmergencyWindow).toEqual({
    type: 'pursuit-emergency-window', status: 'offered', cycle: 3,
    openedAt: '2026-09-28T12:00:00.000Z',
  });
  expect(valid.pursuitEmergencyWindow).not.toHaveProperty('navigationRevision');
  expect(valid.pursuitEmergencyWindow).not.toHaveProperty('groupIds');
  expect(sessionFrom('private-fields-on-public-window', {
    ...sessionData(8),
    pursuitEmergencyWindow: {
      type: 'pursuit-emergency-window', status: 'offered', cycle: 3,
      navigationRevision: 42, groupIds: ['fleet-1'], openedAt: '2026-09-28T12:00:00.000Z',
    },
  })).not.toHaveProperty('pursuitEmergencyWindow');
  expect(sessionFrom('malformed-pursuit-window', {
    ...sessionData(8),
    pursuitEmergencyWindow: {
      type: 'pursuit-emergency-window', status: 'completed', cycle: 3,
      navigationRevision: 42, groupIds: ['fleet-1'], openedAt: '2026-09-28T12:00:00.000Z',
    },
  })).not.toHaveProperty('pursuitEmergencyWindow');
});

// 655-A-parity: the other part of a split fleet reads only that play is paused
// for a ruling elsewhere; nothing about the paused part survives hydration.
it('hydrates the fleet-wide pause for a ruling in another part as a boolean only', () => {
  const scoped = { ...sessionData(12), phase: 'active', currentTurn: 4, activeVesselIds: ['aegis', 'shepherd'],
    memberSessionScope: { groupId: 'fleet-2', vesselIds: ['shepherd'], craftIds: [] } };
  const paused = sessionFrom('paused-elsewhere', { ...scoped, fleetPausedForRulingElsewhere: true,
    pursuitEmergencyPausedShipIds: ['aegis'] });
  expect(paused.fleetPausedForRulingElsewhere).toBe(true);
  expect(paused).not.toHaveProperty('pursuitEmergencyPausedShipIds');
  expect(paused).not.toHaveProperty('pursuitEmergencyWindow');
  expect(sessionFrom('not-paused', { ...scoped, fleetPausedForRulingElsewhere: 'yes' }))
    .not.toHaveProperty('fleetPausedForRulingElsewhere');
});

it('hydrates only a safe Boa recycling cycle ledger', () => {
  expect(sessionFrom('boa-recycling', {
    ...sessionData(20), boaRecycling: { cycle: 3, revision: 4, exchangesThisCycle: 2 },
  }).boaRecycling).toEqual({ cycle: 3, revision: 4, exchangesThisCycle: 2 });
  expect(sessionFrom('legacy-boa-recycling', sessionData(20)).boaRecycling)
    .toEqual({ cycle: 0, revision: 0, exchangesThisCycle: 0 });
  expect(sessionFrom('malformed-boa-recycling', {
    ...sessionData(20), boaRecycling: { cycle: 3, revision: 4, exchangesThisCycle: 3 },
  }).boaRecycling).toBeNull();
  expect(sessionFrom('malformed-boa-cargo', {
    ...sessionData(20), shuttleCargo: { boa: { food: 1 } },
  }).boaRecycling).toBeNull();
  expect(sessionFrom('unsafe-boa-cargo', {
    ...sessionData(20), shuttleCargo: { boa: { scrap: -1 } },
  }).boaRecycling).toBeNull();
});

it('hydrates only canonical per-shuttle evacuation accounting', () => {
  const session = sessionFrom('s1', {
    ...sessionData(8),
    shuttleEvacuations: {
      hummingbird: { cycle: 3, moved: 2_000, revision: 4 },
      starlight: { cycle: 3, moved: 5_001, revision: 1 },
      endeavour: { cycle: 3, moved: 1_000, revision: 1, forged: true },
      unknown: { cycle: 3, moved: 1_000, revision: 1 },
    },
  });
  expect(session.shuttleEvacuations).toEqual({
    hummingbird: { cycle: 3, moved: 2_000, revision: 4 },
  });
});

// #596 (risk review S4b): a craft's holder reads that its teams went to a boarding defence, and what came back.
it('hydrates only canonical craft boarding defence notices', () => {
  const committed = { attackId: 'wolf-attack-1', turn: 3, shipId: 'aegis', committed: 2, status: 'committed',
    updatedAt: '2026-10-03T12:00:00.000Z' };
  const resolved = { ...committed, shipId: 'dione', status: 'resolved', lost: 1, returned: 1, securityTeamsAfter: 2 };
  const settled = { ...committed, status: 'settled', securityTeamsAfter: null };
  const session = sessionFrom('s1', {
    ...sessionData(8),
    shuttleBoardingDefence: {
      philia: committed,
      pallas: resolved,
      chepu: settled,
      starlight: { ...committed, status: 'lost' },
      hummingbird: { ...committed, committed: -1 },
      endeavour: { ...committed, forged: true },
      unknown: committed,
    },
  });
  expect(session.shuttleBoardingDefence).toEqual({ philia: committed, pallas: resolved, chepu: settled });
});

it('hydrates only canonical service-shuttle recharge accounting', () => {
  const session = sessionFrom('s1', {
    ...sessionData(8),
    serviceShuttleRecharges: {
      condor: { cycle: 3, hostShipId: 'quellon', consoleId: 'hydroponics', revision: 2 },
      wobbly: { cycle: 3, hostShipId: 'unknown', consoleId: 'reactor', revision: 1 },
      'black-sheep': {
        cycle: 3, hostShipId: 'shepherd', consoleId: 'sensors', revision: 1, forged: true,
      },
      starlight: { cycle: 3, hostShipId: 'aegis', consoleId: 'sensors', revision: 1 },
    },
  });
  expect(session.serviceShuttleRecharges).toEqual({
    condor: { cycle: 3, hostShipId: 'quellon', consoleId: 'hydroponics', revision: 2 },
  });
});

it('projects only a valid base Capybara cargo ledger for an admitted docked vessel', () => {
  const base = {
    ...sessionData(8),
    expansion: 'base',
    capybaraEnabled: true,
    activeVesselIds: ['aegis'],
    smallShipStates: {
      'capybara-small': {
        id: 'capybara-small', hostShipId: 'aegis', dockingRevision: 2,
        population: 700, unrest: 0,
        cycle: { step: 0, revision: 0, results: {}, charges: [] },
      },
    },
    shipResources: {
      aegis: { securityTeams: 2, ore: 3, fuel: 4, food: 5, water: 6, materials: 7 },
    },
  };
  expect(sessionFrom('admitted-capybara-cargo', {
    ...base,
    baseCapybaraCargo: {
      revision: 3,
      inventory: { securityTeams: 1, ore: 2, fuel: 3, food: 4, water: 5, materials: 6 },
    },
  }).baseCapybaraCargo).toEqual({
    revision: 3,
    inventory: { securityTeams: 1, ore: 2, fuel: 3, food: 4, water: 5, materials: 6 },
  });
  expect(sessionFrom('undocked-capybara-cargo', {
    ...base,
    smallShipStates: {},
    baseCapybaraCargo: {
      revision: 3,
      inventory: { securityTeams: 1, ore: 2, fuel: 3, food: 4, water: 5, materials: 6 },
    },
  }).baseCapybaraCargo).toBeUndefined();
  expect(sessionFrom('malformed-capybara-cargo', {
    ...base,
    baseCapybaraCargo: {
      revision: 3,
      inventory: { securityTeams: 1, ore: 2, fuel: 3, food: 4, water: 5, materials: 6, scrap: 99 },
    },
  }).baseCapybaraCargo).toBeUndefined();
});

it('hydrates only the exact member-safe PDF Escort Wing view', () => {
  const view = {
    type: 'pdf-escort-fighter-wing-view',
    revision: 2,
    cycle: 2,
    capacity: 4,
    fighters: 3,
    launched: true,
    mediumResolved: true,
    mediumActionCount: 2,
    shortResolved: false,
    shortRollCount: 0,
    losses: 1,
  };
  expect(sessionFrom('pdf-wing', { ...sessionData(8), pdfEscortWing: view }).pdfEscortWing)
    .toEqual(view);
  expect(sessionFrom('malformed-pdf-wing', {
    ...sessionData(8),
    pdfEscortWing: { ...view, mediumActionFighterIndexes: [1, 2] },
  }).pdfEscortWing).toBeUndefined();
  expect(sessionFrom('legacy-pdf-wing', sessionData(8)).pdfEscortWing).toMatchObject({
    fighters: 4,
    capacity: 4,
    launched: false,
  });
});

it('hydrates only internally consistent Highwall mining results', () => {
  const valid = sessionFrom('highwall', {
    ...sessionData(8),
    highwallMining: {
      cycle: 2, revision: 2,
      operations: [
        { requestId: 'one', resource: 'materials', rolls: [4], amount: 4 },
        { requestId: 'two', resource: 'ore', rolls: [2, 3, 5], amount: 10 },
      ],
    },
  });
  expect(valid.highwallMining).toMatchObject({ cycle: 2, revision: 2 });
  expect(sessionFrom('bad-highwall', {
    ...sessionData(8),
    highwallMining: {
      cycle: 2, revision: 1,
      operations: [{ requestId: 'one', resource: 'ore', rolls: [2, 3, 5], amount: 11 }],
    },
  }).highwallMining).toBeUndefined();
  expect(sessionFrom('duplicate-highwall', {
    ...sessionData(8),
    highwallMining: {
      cycle: 2, revision: 2,
      operations: [
        { requestId: 'same', resource: 'materials', rolls: [2], amount: 2 },
        { requestId: 'same', resource: 'materials', rolls: [3], amount: 3 },
      ],
    },
  }).highwallMining).toBeUndefined();
});

it('hydrates only a canonical private fleet-group vessel tuple', () => {
  const callbacks: Array<(snapshot: ReturnType<typeof sessionSnapshot>) => void> = [];
  vi.mocked(onSnapshot).mockImplementation((...args: unknown[]) => {
    const callback = typeof args[1] === 'function' ? args[1] : args[2];
    callbacks.push(callback as (snapshot: ReturnType<typeof sessionSnapshot>) => void);
    return vi.fn();
  });
  const onPlayerDiscovery = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    onPlayerDiscovery,
  });
  callbacks[2]?.({
    metadata: { fromCache: false }, exists: () => true,
    data: () => ({
      groupId: 'fleet-1', shipId: 'quellon', fleetGroupVesselIds: ['quellon', 'capybara'],
      currentCoordinate: '0000', knownCoordinates: ['0000'],
      knownSystems: { 'system-01': '0000' }, pursuitDistance: 0, navigationLogs: [], revision: 1,
    }),
  } as never);
  expect(onPlayerDiscovery).toHaveBeenCalledWith(expect.objectContaining({
    groupId: 'fleet-1', fleetGroupVesselIds: ['quellon', 'capybara'],
  }));
});

it('hydrates retained shuttle custody without resurrecting its destroyed-host docking', () => {
  const session = sessionFrom('retained-shuttle', {
    ...sessionData(20),
    activeVesselIds: ['aegis', 'dione', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
    shuttleDockings: [
      { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' },
    ],
    retainedShuttles: {
      'snn-press-shuttle': {
        status: 'retained', shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer',
        holderUid: 'press', destroyedHostShipId: 'dione', controlRevision: 1,
        retainedAt: '2026-09-21T09:30:00.000Z',
      },
      forged: {
        status: 'retained', shuttleId: 'forged', ownerRoleId: 'press-officer',
        holderUid: 'press', destroyedHostShipId: 'dione', controlRevision: 1,
        retainedAt: '2026-09-21T09:30:00.000Z',
      },
    },
  });
  expect(session.retainedShuttles).toEqual({
    'snn-press-shuttle': {
      status: 'retained', shuttleId: 'snn-press-shuttle', ownerRoleId: 'press-officer',
      holderUid: 'press', destroyedHostShipId: 'dione', controlRevision: 1,
      retainedAt: '2026-09-21T09:30:00.000Z',
    },
  });
  expect(session.shuttleDockings?.some((docking) =>
    docking.shuttleId === 'snn-press-shuttle')).toBe(false);
});

it('hydrates the facilitator record of craft lost with destroyed ships and drops malformed entries (#630)', () => {
  const session = sessionFrom('lost-craft', {
    ...sessionData(20),
    lostShuttles: {
      'snn-press-shuttle': { shuttleId: 'snn-press-shuttle', destroyedHostShipId: 'dione',
        lostAt: '2026-09-21T09:30:00.000Z' },
      philia: { shuttleId: 'starlight', destroyedHostShipId: 'dione', lostAt: '2026-09-21T09:30:00.000Z' },
      forged: { shuttleId: 'forged', destroyedHostShipId: 'dione', lostAt: '2026-09-21T09:30:00.000Z' },
    },
  });
  expect(session.lostShuttles).toEqual({
    'snn-press-shuttle': { shuttleId: 'snn-press-shuttle', destroyedHostShipId: 'dione',
      lostAt: '2026-09-21T09:30:00.000Z' },
  });
  expect(sessionFrom('none', sessionData(8)).lostShuttles).toEqual({});
});

it('hydrates pending attack Scrap pickups and drops malformed entries', () => {
  const session = sessionFrom('pickups', {
    ...sessionData(8),
    attackScrapPickups: {
      aegis: [{ attackId: 'wolf-attack-7', turn: 7, destroyed: false },
        { attackId: 'wolf-attack-8', turn: 0, destroyed: false }],
      dione: [{ attackId: 'wolf-attack-7', turn: 7, destroyed: true, scrap: 4 }],
      quellon: [{ attackId: 'wolf-attack-8', turn: 8, destroyed: true }],
      'not-a-ship': [{ attackId: 'wolf-attack-8', turn: 8, destroyed: true }],
    },
  });
  expect(session.attackScrapPickups).toEqual({
    aegis: [{ attackId: 'wolf-attack-7', turn: 7, destroyed: false }],
    quellon: [{ attackId: 'wolf-attack-8', turn: 8, destroyed: true }],
  });
  expect(sessionFrom('none', sessionData(8)).attackScrapPickups).toEqual({});
});

it('hydrates the facilitator-only Boa choice pending flags and drops anything but a true flag', () => {
  const session = sessionFrom('boa-pending', {
    ...sessionData(8),
    boaReclamationPending: {
      'arrival-fleet-1-A-5143': true,
      'arrival-fleet-1-A-4000': 'L-1',
      'bad id/with slash': true,
    },
  });
  expect(session.boaReclamationPending).toEqual({ 'arrival-fleet-1-A-5143': true });
  expect(sessionFrom('none', sessionData(8)).boaReclamationPending).toBeUndefined();
});

it('hydrates only canonical quarantine docking state with communications allowed', () => {
  const session = sessionFrom('quarantine', {
    ...sessionData(8),
    quarantineDocking: {
      type: 'quarantine-docking', status: 'active', crisisId: 'outbreak-1',
      crisisRevision: 2, revision: 3, affectedShipIds: ['aegis'], communications: 'allowed',
      acceptedByShip: {
        aegis: {
          shipId: 'aegis', shuttleId: 'starlight', cycle: 2,
          requestId: 'dock-1', acceptedAt: '2026-09-21T12:00:00.000Z',
        },
      },
    },
  });
  expect(session.quarantineDocking).toMatchObject({
    status: 'active', communications: 'allowed',
    acceptedByShip: { aegis: { shuttleId: 'starlight', cycle: 2 } },
  });
  expect(sessionFrom('bad-quarantine', {
    ...sessionData(8),
    quarantineDocking: {
      type: 'quarantine-docking', status: 'active', crisisId: 'outbreak-1',
      crisisRevision: 2, revision: 3, affectedShipIds: ['aegis'],
      acceptedByShip: {}, communications: 'blocked',
    },
  }).quarantineDocking).toBeUndefined();
});

it('hydrates only a canonical group-audienced shuttle departure document', () => {
  const valid = {
    status: 'requested', requestId: 'departure-1', shuttleId: 'starlight',
    holderUid: 'holder', fleetGroupId: 'fleet-1', originShipId: 'aegis',
    destinationShipId: 'icebreaker', cycle: 2, controlRevision: 4,
    requestedAt: '2026-01-01T00:10:00.000Z',
  } as const;
  const callbacks: Array<(snapshot: unknown) => void> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, _options: unknown, callback: unknown) => {
    callbacks.push(callback as (snapshot: unknown) => void);
    return vi.fn();
  }) as never);
  const onDeparture = vi.fn();
  subscribeShuttleDeparture('s1', 'starlight', onDeparture);
  callbacks[0]?.({
    metadata: { fromCache: false }, exists: () => true, data: () => valid,
  });
  callbacks[0]?.({
    metadata: { fromCache: false }, exists: () => true,
    data: () => ({ ...valid, unexpected: true }),
  });

  expect(onDeparture.mock.calls).toEqual([[null], [valid], [null]]);
});

it('hydrates a canonical group-private shuttle transit document', () => {
  const valid = {
    status: 'in-transit', requestId: 'departure-1', transitRequestId: 'transit-1',
    shuttleId: 'starlight', holderUid: 'holder', fleetGroupId: 'fleet-1',
    originShipId: 'aegis', destinationShipId: 'icebreaker', cycle: 2, controlRevision: 4,
    requestedAt: '2026-01-01T00:10:00.000Z', revision: 1,
    originDepartedAt: '2026-01-01T00:10:01.000Z',
    routeLegs: [{ fromShipId: 'aegis', toShipId: 'icebreaker',
      originPosition: { x: 0, y: 0, z: 0 }, destinationPosition: { x: 0.26, y: -0.12, z: 0.28 },
      departedAt: '2026-01-01T00:10:01.000Z', arrivesAt: '2026-01-01T00:11:01.000Z' }],
    originPosition: { x: 0, y: 0, z: 0 }, currentPosition: { x: 0, y: 0, z: 0 },
    destinationPosition: { x: 0.26, y: -0.12, z: 0.28 },
    velocity: { x: 0.26 / 60, y: -0.12 / 60, z: 0.28 / 60 },
    departedAt: '2026-01-01T00:10:01.000Z', arrivesAt: '2026-01-01T00:11:01.000Z',
  } as const;
  const publicValid = Object.fromEntries(Object.entries(valid).filter(([key]) =>
    !['originShipId', 'originDepartedAt', 'routeLegs', 'originPosition'].includes(key)));
  const callbacks: Array<(snapshot: unknown) => void> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, _options: unknown, callback: unknown) => {
    callbacks.push(callback as (snapshot: unknown) => void);
    return vi.fn();
  }) as never);
  const onDeparture = vi.fn();
  subscribeShuttleDeparture('s1', 'starlight', onDeparture);
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => publicValid });
  expect(onDeparture).toHaveBeenCalledWith(publicValid);
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => valid });
  expect(onDeparture).toHaveBeenLastCalledWith(null);
});

it('hydrates a server-retargeted current leg without exposing immutable history', () => {
  const valid = {
    status: 'in-transit', requestId: 'departure-1', transitRequestId: 'transit-1',
    shuttleId: 'starlight', holderUid: 'holder', fleetGroupId: 'fleet-1',
    originShipId: 'aegis', destinationShipId: 'dione', cycle: 2, controlRevision: 4,
    requestedAt: '2026-01-01T00:10:00.000Z', revision: 2,
    originDepartedAt: '2026-01-01T00:10:01.000Z',
    routeLegs: [
      { fromShipId: 'aegis', toShipId: 'icebreaker',
        originPosition: { x: 0, y: 0, z: 0 }, destinationPosition: { x: 0.26, y: -0.12, z: 0.28 },
        departedAt: '2026-01-01T00:10:01.000Z', arrivesAt: '2026-01-01T00:11:01.000Z' },
      { fromShipId: 'icebreaker', toShipId: 'dione',
        originPosition: { x: 0.13, y: -0.06, z: 0.14 }, destinationPosition: { x: -0.32, y: 0.18, z: 0.22 },
        departedAt: '2026-01-01T00:10:31.000Z', arrivesAt: '2026-01-01T00:11:31.000Z' },
    ],
    originPosition: { x: 0, y: 0, z: 0 }, currentPosition: { x: 0.13, y: -0.06, z: 0.14 },
    destinationPosition: { x: -0.32, y: 0.18, z: 0.22 },
    velocity: { x: -0.0075, y: 0.004, z: 0.0013333333333333333 },
    departedAt: '2026-01-01T00:10:31.000Z', arrivesAt: '2026-01-01T00:11:31.000Z',
  } as const;
  const publicValid = Object.fromEntries(Object.entries(valid).filter(([key]) =>
    !['originShipId', 'originDepartedAt', 'routeLegs', 'originPosition'].includes(key)));
  const callbacks: Array<(snapshot: unknown) => void> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, _options: unknown, callback: unknown) => {
    callbacks.push(callback as (snapshot: unknown) => void);
    return vi.fn();
  }) as never);
  const onDeparture = vi.fn();
  subscribeShuttleDeparture('s1', 'starlight', onDeparture);
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => publicValid });
  expect(onDeparture).toHaveBeenCalledWith(publicValid);
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
    ...publicValid,
    currentPosition: { x: 0.9, y: 0.9, z: 0.9 },
    velocity: { x: (-0.32 - 0.9) / 60, y: (0.18 - 0.9) / 60, z: (0.22 - 0.9) / 60 },
  }) });
  expect(onDeparture).toHaveBeenLastCalledWith(expect.objectContaining({
    currentPosition: { x: 0.9, y: 0.9, z: 0.9 },
  }));
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
    ...publicValid,
    requestedAt: '2026-01-01T00:10:01.001Z',
  }) });
  expect(onDeparture).toHaveBeenLastCalledWith(expect.objectContaining({
    requestedAt: '2026-01-01T00:10:01.001Z',
  }));
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
    ...publicValid,
    routeLegs: valid.routeLegs,
  }) });
  expect(onDeparture).toHaveBeenLastCalledWith(null);
});

it.each([
  [8, 'aegis'],
  [11, 'aegis'],
  [12, 'dione'],
  [18, 'dione'],
  [19, 'dione'],
  [20, 'dione'],
] as const)('hydrates the persisted %i-player SNN host from Firestore data', (playerCount, shipId) => {
  const session = sessionFrom(`s-${playerCount}`, sessionData(playerCount));

  expect(session.shuttleDockings).toEqual(expect.arrayContaining([
    expect.objectContaining({ shuttleId: 'snn-press-shuttle', shipId }),
  ]));
});

it('projects Press occupancy as a public boolean without exposing its holder', () => {
  const session = sessionFrom('press-occupancy', {
    ...sessionData(8),
    pressEnabled: true,
    pressHolderUid: 'private-holder-uid',
  });

  expect(session.pressClaimed).toBe(true);
  expect(session).not.toHaveProperty('pressHolderUid');
});

it('hydrates only a valid privacy-safe pursuit failure outcome', () => {
  const outcome = {
    type: 'game-outcome' as const,
    result: 'failure' as const,
    cause: 'pursuit-limit' as const,
    cycle: 3,
    navigationRevision: 9,
    occurredAt: '2026-09-06T12:20:07.000Z',
  };
  expect(sessionFrom('pursuit-failure', {
    ...sessionData(8), phase: 'failure', currentTurn: 3, gameOutcome: outcome,
  }).gameOutcome).toEqual(outcome);
  expect(sessionFrom('malformed-pursuit-failure', {
    ...sessionData(8), phase: 'failure', currentTurn: 3,
    gameOutcome: { ...outcome, groupId: 'private-group', navigationRevision: '9' },
  }).gameOutcome).toBeUndefined();
});

it('hydrates a privacy-safe total fleet loss without hiding retained craft state', () => {
  const outcome = {
    type: 'game-outcome' as const,
    result: 'failure' as const,
    cause: 'total-fleet-loss' as const,
    cycle: 0,
    occurredAt: '2026-09-20T14:30:00.000Z',
  };
  const session = sessionFrom('total-fleet-loss', {
    ...sessionData(8), phase: 'failure', currentTurn: 0, gameOutcome: outcome,
    activeVesselIds: ['aegis'],
    shuttleCargo: { starlight: { food: 2 } },
    smallShipStates: { gorgoneion: { id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 2, population: 1_000, unrest: 1, cycle: { step: 1, revision: 3, results: { '1': 'Rations applied.' }, charges: [], turn: 1 } } },
  });
  expect(session.gameOutcome).toEqual(outcome);
  expect(session.shuttleCargo).toEqual({ starlight: { food: 2 } });
  expect(session.smallShipStates?.gorgoneion).toMatchObject({
    id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 2, population: 1_000,
  });
  expect(sessionFrom('malformed-total-fleet-loss', {
    ...sessionData(8), phase: 'failure', currentTurn: 0,
    gameOutcome: { ...outcome, destroyedShipIds: ['aegis'] },
  }).gameOutcome).toBeUndefined();
});

it('hydrates the committed candidate ending an entitled member reads, and nothing malformed', () => {
  const outcome = {
    type: 'game-outcome' as const,
    result: 'success' as const,
    cause: 'candidate-complete' as const,
    candidateCode: 'P' as const,
    cycle: 2,
    occurredAt: '2026-12-01T12:00:00.000Z',
  };
  expect(sessionFrom('station-ending', {
    ...sessionData(8), phase: 'success', currentTurn: 2, gameOutcome: outcome,
  }).gameOutcome).toEqual(outcome);
  for (const malformed of [
    { ...outcome, candidateCode: 'Q' },
    { ...outcome, groupId: 'fleet-1' },
    { ...outcome, cycle: 0 },
  ]) {
    expect(sessionFrom('malformed-station-ending', {
      ...sessionData(8), phase: 'success', currentTurn: 2, gameOutcome: malformed,
    }).gameOutcome).toBeUndefined();
  }
});

it('hydrates a privacy-safe Deep Nebula candidate success and refuses extra fields', () => {
  const outcome = {
    type: 'game-outcome' as const,
    result: 'success' as const,
    cause: 'candidate-complete' as const,
    candidateCode: 'O' as const,
    cycle: 4,
    occurredAt: '2026-12-01T20:00:00.000Z',
  };
  expect(sessionFrom('nebula-success', {
    ...sessionData(8), phase: 'success', currentTurn: 4, gameOutcome: outcome,
  }).gameOutcome).toEqual(outcome);
  expect(sessionFrom('malformed-nebula-success', {
    ...sessionData(8), phase: 'success', currentTurn: 4,
    gameOutcome: { ...outcome, die: 6, scoutModifier: 2 },
  }).gameOutcome).toBeUndefined();
});

it('hydrates only an internally consistent privacy-safe survivor outcome', () => {
  const outcome = {
    type: 'survivor-outcome' as const,
    cycle: 6,
    occurredAt: '2026-09-20T18:00:00.000Z',
    fleetShipPopulation: 27_000,
    survivingShipPopulation: 2_000,
    evacuatedPopulation: 16_000,
    escapePodCapacity: 16_000,
    lostPopulation: 9_000,
    smallVesselPopulation: 900,
    admittedVesselPopulation: 39_995,
    finalSurvivors: 58_895,
    survivingShipIds: ['aegis'],
    lostOrDestroyedShipIds: ['dione'],
  };
  expect(sessionFrom('survivor-outcome', {
    ...sessionData(8), phase: 'failure', survivorOutcome: outcome,
  }).survivorOutcome).toEqual(outcome);
  expect(sessionFrom('malformed-survivor-outcome', {
    ...sessionData(8), phase: 'failure',
    survivorOutcome: { ...outcome, finalSurvivors: 999_999, privatePlayerUids: ['secret'] },
  }).survivorOutcome).toBeUndefined();
  expect(sessionFrom('contradictory-pod-outcome', {
    ...sessionData(8), phase: 'failure',
    survivorOutcome: {
      ...outcome,
      fleetShipPopulation: 2_000,
      survivingShipPopulation: 2_000,
      evacuatedPopulation: 0,
      escapePodCapacity: 3_100,
      lostPopulation: 0,
      smallVesselPopulation: 0,
      admittedVesselPopulation: 0,
      finalSurvivors: 2_000,
      survivingShipIds: ['aegis'],
      lostOrDestroyedShipIds: [],
    },
  }).survivorOutcome).toBeUndefined();
});

it('keeps typed entity IDs stable at the session snapshot boundary', () => {
  const session = sessionFrom('typed-session', {
    ...sessionData(8),
    activeVesselIds: ['aegis', 'icebreaker'],
    shipNavigationLogs: {
      aegis: [{
        id: 'jump-1', shipId: 'aegis', type: 'self-jump', origin: '0000', destination: '0001',
        occurredAt: 'TURN 1', stardate: '2026.001.0000',
      }],
    },
    shuttleDockings: [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'TURN 1' }],
    shuttleVisitLog: [{
      id: 'visit-1', shuttleId: 'starlight', shipId: 'aegis', action: 'docked', occurredAt: 'TURN 1',
    }],
  });

  expect(session.id).toBe('typed-session');
  expect(session.activeRoleIds?.[0]).toBe('admiral');
  expect(session.activeVesselIds).toEqual(['aegis', 'icebreaker']);
  expect(session.shipNavigationLogs).toBeUndefined();
  expect(session.shuttleDockings?.[0]).toMatchObject({ shuttleId: 'starlight', shipId: 'aegis' });
  expect(session.shuttleVisitLog?.[0]).toMatchObject({ id: 'visit-1', shuttleId: 'starlight', shipId: 'aegis' });
});

it('fails closed for the full optional small-ship map when a sibling is malformed', () => {
  const session = sessionFrom('small-ship-state-session', {
    ...sessionData(8),
    activeVesselIds: ['aegis'],
    smallShipStates: {
      gorgoneion: {
        id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 2,
        population: 1_000, unrest: 1,
        cycle: {
          step: 1, revision: 3, results: { '1': 'Rations applied.' }, charges: [],
          turn: 1, rationBonus: 6, startedAt: '2026-01-01T00:00:00.000Z',
        },
      },
      warrior: {
        id: 'warrior', hostShipId: 'aegis', dockingRevision: 1,
        population: 'spoofed', unrest: 0,
        cycle: { step: 0, revision: 0, results: {}, charges: [] },
      },
    },
  });
  expect(session.smallShipStates).toEqual({});
});

it.each([
  ['unknown field on the docked ship', {
    gorgoneion: {
      id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 1,
      population: 1_000, unrest: 0, cycle: { step: 0, revision: 0, results: {}, charges: [] },
      admitted: true,
    },
  }],
  ['malformed sibling state', {
    gorgoneion: {
      id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 1,
      population: 1_000, unrest: 0, cycle: { step: 0, revision: 0, results: {}, charges: [] },
    },
    warrior: {
      id: 'warrior', hostShipId: 'aegis', dockingRevision: 1,
      population: 'spoofed', unrest: 0, cycle: { step: 0, revision: 0, results: {}, charges: [] },
    },
  }],
  ['unknown state key', {
    gorgoneion: {
      id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 1,
      population: 1_000, unrest: 0, cycle: { step: 0, revision: 0, results: {}, charges: [] },
    },
    'future-ship': {
      id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 1,
      population: 1_000, unrest: 0, cycle: { step: 0, revision: 0, results: {}, charges: [] },
    },
  }],
] as const)('fails closed through session hydration for %s', (_label, smallShipStates) => {
  const session = sessionFrom('malformed-small-ship-map', {
    ...sessionData(8),
    activeVesselIds: ['aegis'],
    expansion: 'base',
    capybaraEnabled: true,
    smallShipStates,
  });
  const role = REPLACEMENT_ROLE_CATALOG.find((entry) => entry.id === 'gorgoneion-captain')!;
  expect(session.smallShipStates).toEqual({});
  expect(replacementRoleAvailableForSession(role, {
    activeVesselIds: session.activeVesselIds,
    smallShipStates: session.smallShipStates,
    expansion: session.expansion,
    capybaraEnabled: session.capybaraEnabled,
  })).toBe(false);
});

it.each([
  ['missing persisted roster', undefined],
  ['malformed persisted roster', ['aegis', 'gorgoneion']],
] as const)('keeps the setup roster but hides small-ship options when the %s is unavailable', (_label, storedVessels) => {
  const setup = {
    playerCount: 8,
    chartId: 'A',
    expansion: 'base',
    turnLimit: 6,
    dioneEnabled: true,
    capybaraEnabled: true,
    activeRoleIds: ['admiral'],
    activeVesselIds: ['aegis'],
  };
  const data = {
    ...sessionData(8),
    setup,
    expansion: 'base',
    smallShipStates: {
      gorgoneion: {
        id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 1,
        population: 1_000, unrest: 0,
        cycle: { step: 0, revision: 0, results: {}, charges: [] },
      },
    },
    ...(storedVessels === undefined ? {} : { activeVesselIds: storedVessels }),
  };
  const session = sessionFrom('setup-with-untrusted-header', data);
  const role = REPLACEMENT_ROLE_CATALOG.find((entry) => entry.id === 'gorgoneion-captain')!;
  expect(session.activeVesselIds).toEqual(['aegis']);
  expect(session.smallShipStates).toEqual({});
  expect(replacementRoleAvailableForSession(role, {
    activeVesselIds: session.activeVesselIds,
    smallShipStates: session.smallShipStates,
    expansion: session.expansion,
    capybaraEnabled: session.capybaraEnabled,
  })).toBe(false);
});

it('hydrates only a known Gorgoneion repair outcome and preserves malformed history as unavailable', () => {
  expect(sessionFrom('gorg-repair', {
    ...sessionData(8),
    gorgoneionRepairDrones: {
      cycle: 3, revision: 1, hostShipId: 'aegis', systemId: 'reactor',
    },
  }).gorgoneionRepairDrones).toEqual({
    cycle: 3, revision: 1, hostShipId: 'aegis', systemId: 'reactor',
  });
  expect(sessionFrom('gorg-repair-malformed', {
    ...sessionData(8),
    gorgoneionRepairDrones: {
      cycle: 3, revision: 1, hostShipId: 'aegis', systemId: 'reactor', actorUid: 'private',
    },
  }).gorgoneionRepairDrones).toBeNull();
  expect(sessionFrom('gorg-repair-legacy', sessionData(8)).gorgoneionRepairDrones).toEqual({
    cycle: 0, revision: 0, hostShipId: '', systemId: '',
  });
});

it('hydrates only a known Warrior repair outcome and preserves malformed history as unavailable', () => {
  expect(sessionFrom('warrior-repair', {
    ...sessionData(8),
    warriorRepairDrones: {
      cycle: 3, revision: 1, hostShipId: 'icebreaker', systemIds: ['storage', 'reactor'],
    },
  }).warriorRepairDrones).toEqual({
    cycle: 3, revision: 1, hostShipId: 'icebreaker', systemIds: ['storage', 'reactor'],
  });
  expect(sessionFrom('warrior-repair-malformed', {
    ...sessionData(8),
    warriorRepairDrones: {
      cycle: 3, revision: 1, hostShipId: 'icebreaker', systemIds: ['storage', 'reactor'], actorUid: 'private',
    },
  }).warriorRepairDrones).toBeNull();
  expect(sessionFrom('warrior-repair-legacy', sessionData(8)).warriorRepairDrones).toEqual({
    cycle: 0, revision: 0, hostShipId: '', systemIds: [],
  });
});

it('hydrates admitted Voyage 33-0 as a public vessel identity without widening the core roster', () => {
  const session = sessionFrom('voyage-admission-session', {
    ...sessionData(8),
    activeVesselIds: ['aegis'],
    admittedVesselIds: ['voyage-33-0', 'unsupported-vessel', 'voyage-33-0'],
    voyage33Admission: {
      type: 'voyage-admission', sessionId: 'voyage-admission-session', id: 'voyage-33-0', status: 'admitted',
      crisisId: 'approach-1', crisisRevision: 3, population: 40_000, unrest: 0, hostShipId: null,
      commitments: { requiresHostDocking: true, hostProvidesResources: true, maintenanceSteps: [1, 2, 3, 4], maxConsoleCharges: 1 },
    },
    voyage33Maintenance: {
      id: 'voyage-33-0', hostShipId: 'aegis', dockingRevision: 1, population: 40_000, unrest: 0,
      cycle: { step: 4, revision: 4, results: { '1': 'funded' }, charges: ['voyage-reactor'], turn: 1 },
    },
  });
  expect(session.admittedVesselIds).toEqual(['voyage-33-0']);
  expect(session.voyage33Admission).toMatchObject({ id: 'voyage-33-0', population: 40_000, hostShipId: null });
  expect(session.voyage33Maintenance).toMatchObject({ id: 'voyage-33-0', hostShipId: 'aegis', population: 40_000, cycle: { step: 4, charges: ['voyage-reactor'] } });
  expect(session.activeVesselIds).toEqual(['aegis']);

  const malformed = sessionFrom('malformed-voyage-admission-session', {
    ...sessionData(8),
    admittedVesselIds: ['voyage-33-0'],
    voyage33Admission: {
      type: 'voyage-admission', sessionId: 'malformed-voyage-admission-session', id: 'voyage-33-0', status: 'admitted',
      crisisId: 'approach-1', crisisRevision: 3, population: 39_000, unrest: 0, hostShipId: null,
      commitments: { requiresHostDocking: true, hostProvidesResources: true, maintenanceSteps: [1, 2, 3, 4], maxConsoleCharges: 1 },
    },
  });
  expect(malformed.voyage33Admission).toBeUndefined();
  expect(malformed.admittedVesselIds).toEqual([]);
});

it('never hydrates Voyage coordinates from the member session header', () => {
  const admission = {
    type: 'voyage-admission', sessionId: 'voyage-movement-session', id: 'voyage-33-0', status: 'admitted',
    crisisId: 'approach-1', crisisRevision: 3, population: 40_000, unrest: 0, hostShipId: null,
    commitments: { requiresHostDocking: true, hostProvidesResources: true, maintenanceSteps: [1, 2, 3, 4], maxConsoleCharges: 1 },
  };
  const movement = {
    id: 'voyage-33-0', coordinate: '0000', revision: 2,
    jumpState: { lastJumpTurn: 1, emergencyJumpUsed: false },
  };
  const admitted = sessionFrom('voyage-movement-session', {
    ...sessionData(8),
    activeVesselIds: ['aegis'],
    voyage33Admission: admission,
    voyage33Movement: movement,
  });
  expect(admitted.voyage33Movement).toBeUndefined();
  expect(admitted.activeVesselIds).toEqual(['aegis']);

  const malformed = sessionFrom('voyage-movement-malformed', {
    ...sessionData(8),
    voyage33Admission: { ...admission, sessionId: 'voyage-movement-malformed' },
    voyage33Movement: { ...movement, coordinate: '9999' },
  });
  expect(malformed.voyage33Movement).toBeUndefined();

  const unadmitted = sessionFrom('voyage-movement-unadmitted', {
    ...sessionData(8),
    voyage33Movement: movement,
  });
  expect(unadmitted.voyage33Movement).toBeUndefined();
});

it.each(['active', 'complete'] as const)('preserves the %s Demo boundary across live session snapshots', (status) => {
  const marker = { status, finalCycle: 1 };
  expect(sessionFrom('demo-snapshot', {
    ...sessionData(8), currentTurn: 1, singlePlayerDemo: marker,
  }).singlePlayerDemo).toEqual(marker);
});

it.each([
  null, [], { status: 'active', finalCycle: 2 },
  { status: 'unknown', finalCycle: 1 }, { finalCycle: 1 },
  { status: 'active', finalCycle: 1, privatePayload: 'hidden' },
])('does not project malformed Demo markers: %j', (singlePlayerDemo) => {
  expect(sessionFrom('demo-malformed', {
    ...sessionData(8), currentTurn: 1, singlePlayerDemo,
  }).singlePlayerDemo).toBeUndefined();
});

it('hydrates the complete turn entity only when its server fields are valid', () => {
  const session = sessionFrom('turn-state-session', {
    ...sessionData(8),
    currentTurn: 2,
    turnLimit: 7,
    turnPhase: {
      turn: 2,
      teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
      openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    turnState: {
      currentTurn: 2,
      maxTurn: 7,
      phase: 'coordination',
      phaseRevision: 4,
      startedAt: '2026-01-01T00:05:00.000Z',
      endsAt: '2026-01-01T00:20:00.000Z',
    },
  });
  expect(session.turnState).toEqual({
    currentTurn: 2,
    maxTurn: 7,
    phase: 'coordination',
    phaseRevision: 4,
    startedAt: '2026-01-01T00:05:00.000Z',
    endsAt: '2026-01-01T00:20:00.000Z',
  });
  expect(sessionFrom('malformed-turn-state-session', {
    ...sessionData(8),
    currentTurn: 2,
    turnLimit: 7,
    turnPhase: {
      turn: 2,
      teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
      openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    turnState: { currentTurn: 1, maxTurn: 7, phase: 'team' },
  }).turnState).toBeUndefined();
  expect(sessionFrom('mismatched-turn-state-session', {
    ...sessionData(8),
    currentTurn: 2,
    turnLimit: 7,
    turnPhase: {
      turn: 2,
      teamPhaseEndsAt: '2026-01-01T00:05:00.000Z',
      openAirspaceEndsAt: '2026-01-01T00:20:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
    },
    turnState: {
      currentTurn: 2,
      maxTurn: 8,
      phase: 'coordination',
      phaseRevision: 2,
      startedAt: '2026-01-01T00:05:00.000Z',
      endsAt: '2026-01-01T00:20:00.000Z',
    },
  }).turnState).toBeUndefined();
});

it('removes hidden state nested in public and crew projections while preserving operations', () => {
  const session = sessionFrom('redaction-session', {
    ...sessionData(8),
    activeVesselIds: ['aegis'],
    confettiUsedShipIds: ['aegis', { candidateBonus: 4 }],
    shuttleDockings: [{
      shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START', facilitatorNote: 'hidden',
    }, {
      shuttleId: 'wolfAssignment', shipId: 'aegis', dockedAt: 'SESSION START',
    }, {
      shuttleId: 'starlight', shipId: 'wolfAssignment', dockedAt: 'SESSION START',
    }],
    shuttleVisitLog: [{
      id: 'starlight-initial-aegis-docking', shuttleId: 'starlight', shipId: 'aegis',
      action: 'docked', occurredAt: 'SESSION START', deckOrder: ['5d'],
    }, {
      id: 'secret-visit', shuttleId: 'wolfAssignment', shipId: 'aegis',
      action: 'docked', occurredAt: 'SESSION START', wolfAssignment: 'hidden',
    }, {
      id: 'secret-host', shuttleId: 'starlight', shipId: 'wolfAssignment',
      action: 'docked', occurredAt: 'SESSION START',
    }],
    pursuitGroups: { fleet: 2, 'fleet-2': 4, candidateBonus: 4, overflowing: 11 },
    fleetRedAlert: { active: true, revision: 2, candidateBonus: 3 },
    shipGalacticCoordinates: { aegis: '0011', facilitatorNote: 'hidden adjudication' },
    maintenanceCycles: {
      aegis: {
        step: 2,
        revision: 4,
        results: { '1': 'Storage intact.' },
        charges: ['jump-drive'],
        refuelled: [],
        facilitatorNotes: 'keep this private',
      },
    },
    shuttleCargo: {
      starlight: { food: 3, privateCard: 'hidden-card', candidateBonus: 4 },
    },
    shipDamage: {
      aegis: { damagedSystemIds: ['storage'], destroyed: false, deckOrder: ['5d'] },
    },
    shipUpgrades: {
      aegis: ['storage', { candidateBonus: 2 }],
    },
    shipSurvivors: { aegis: 2_000, notes: 4 },
    shipMutinies: { aegis: {
      status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'TURN 1',
      oldCaptainUid: 'private-former-cover', facilitatorNote: 'hidden',
    } },
    unrestAlerts: {
      aegis: {
        shipId: 'aegis', shipName: 'AEGIS', targetGmInstanceIds: ['bridge'],
        createdAt: 'TURN 1', facilitatorNote: 'hidden',
      },
    },
    populationAlerts: {
      aegis: {
        shipId: 'aegis', shipName: 'AEGIS', targetGmInstanceIds: ['bridge'],
        population: 1, createdAt: 'TURN 1', loyalty: 'hidden',
      },
    },
    facilitatorNotes: { aegis: 'hidden adjudication' },
  });

  expect(session.maintenanceCycles?.aegis).toMatchObject({
    step: 2,
    revision: 4,
    results: { '1': 'Storage intact.' },
  });
  expect(session.shuttleCargo?.starlight).toEqual({ food: 3 });
  expect(session.shipDamage?.aegis).toEqual({ damagedSystemIds: ['storage'], destroyed: false });
  expect(session.shipUpgrades?.aegis).toEqual(['storage']);
  expect(session.shipMutinies?.aegis).toEqual({
    status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'TURN 1',
  });
  expect(session.shipGalacticCoordinates).toBeUndefined();
  expect(session.pursuitGroups).toBeUndefined();
  expect(session.confettiUsedShipIds).toEqual(['aegis']);
  expect(session.shuttleDockings).toEqual(expect.arrayContaining([
    expect.objectContaining({ shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START' }),
  ]));
  expect(session.shuttleDockings).not.toEqual(expect.arrayContaining([
    expect.objectContaining({ shuttleId: 'wolfAssignment' }),
    expect.objectContaining({ shipId: 'wolfAssignment' }),
  ]));
  expect(session.shuttleVisitLog).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'starlight-initial-aegis-docking', shuttleId: 'starlight' }),
  ]));
  expect(session.shuttleVisitLog).not.toEqual(expect.arrayContaining([
    expect.objectContaining({ shuttleId: 'wolfAssignment' }),
    expect.objectContaining({ shipId: 'wolfAssignment' }),
  ]));
  expect(session.unrestAlerts?.aegis).toEqual({
    shipId: 'aegis', shipName: 'AEGIS', targetGmInstanceIds: ['bridge'], createdAt: 'TURN 1',
  });
  expect(session.populationAlerts?.aegis).toEqual({
    shipId: 'aegis', shipName: 'AEGIS', targetGmInstanceIds: ['bridge'], population: 1, createdAt: 'TURN 1',
  });
  expect(session).not.toHaveProperty('facilitatorNotes');

  const crewProjection = projectShipState(session, 'aegis');
  expect(crewProjection).toMatchObject({
    shipId: 'aegis',
    galacticCoordinate: '0000',
    maintenanceCycle: { step: 2, revision: 4 },
    damage: { damagedSystemIds: ['storage'], destroyed: false },
  });
  expect(crewProjection).not.toHaveProperty('facilitatorNotes');
});

it('hydrates only bounded Blacksmith repair history', () => {
  expect(sessionFrom('blacksmith-history', {
    ...sessionData(8),
    blacksmithRepairs: {
      cycle: 3, revision: 2,
      hosts: [
        { shipId: 'icebreaker', systemIds: ['reactor', 'storage'] },
        { shipId: 'dione', systemIds: ['jump-drive'] },
      ],
    },
  }).blacksmithRepairs).toEqual({
    cycle: 3, revision: 2,
    hosts: [
      { shipId: 'icebreaker', systemIds: ['reactor', 'storage'] },
      { shipId: 'dione', systemIds: ['jump-drive'] },
    ],
  });
  expect(sessionFrom('bad-blacksmith-history', {
    ...sessionData(8),
    blacksmithRepairs: {
      cycle: 3, revision: 2,
      hosts: [{ shipId: 'icebreaker', systemIds: ['reactor', 'reactor'] }],
    },
  }).blacksmithRepairs).toBeUndefined();
});

it('hydrates only bounded Macaw repair history', () => {
  expect(sessionFrom('macaw-history', {
    ...sessionData(8),
    macawRepairs: {
      cycle: 3, revision: 2,
      hosts: [
        { shipId: 'capybara', systemIds: ['reactor', 'storage'] },
        { shipId: 'aegis', systemIds: ['jump-drive', 'fighter-bay-alpha'] },
      ],
    },
  }).macawRepairs).toEqual({
    cycle: 3, revision: 2,
    hosts: [
      { shipId: 'capybara', systemIds: ['reactor', 'storage'] },
      { shipId: 'aegis', systemIds: ['jump-drive', 'fighter-bay-alpha'] },
    ],
  });
  expect(sessionFrom('bad-macaw-history', {
    ...sessionData(8),
    macawRepairs: {
      cycle: 3, revision: 2,
      hosts: [{ shipId: 'capybara', systemIds: ['reactor', 'reactor'] }],
    },
  }).macawRepairs).toBeUndefined();
  expect(sessionFrom('bad-macaw-console-history', {
    ...sessionData(8),
    macawRepairs: {
      cycle: 3, revision: 2,
      hosts: [{ shipId: 'aegis', systemIds: ['not-a-console'] }],
    },
  }).macawRepairs).toBeUndefined();
});

it('hydrates only canonical Chacau damage-deck history', () => {
  expect(sessionFrom('chacau-history', {
    ...sessionData(8),
    chacauRepairs: {
      cycle: 3, revision: 2,
      hosts: [{ shipId: 'aegis', systemIds: ['fighter-bay-alpha'] }],
    },
  }).chacauRepairs).toEqual({
    cycle: 3, revision: 2,
    hosts: [{ shipId: 'aegis', systemIds: ['fighter-bay-alpha'] }],
  });
  expect(sessionFrom('bad-chacau-console-history', {
    ...sessionData(8),
    chacauRepairs: {
      cycle: 3, revision: 2,
      hosts: [{ shipId: 'aegis', systemIds: ['not-a-damage-card'] }],
    },
  }).chacauRepairs).toBeUndefined();
});

it('hydrates only canonical Ally damage-deck history', () => {
  expect(sessionFrom('ally-history', {
    ...sessionData(8),
    allyRepairs: {
      cycle: 3, revision: 2,
      hosts: [{ shipId: 'shepherd', systemIds: ['reactor', 'storage'] }],
    },
  }).allyRepairs).toEqual({
    cycle: 3, revision: 2,
    hosts: [{ shipId: 'shepherd', systemIds: ['reactor', 'storage'] }],
  });
  expect(sessionFrom('ally-aegis-history', {
    ...sessionData(8),
    allyRepairs: {
      cycle: 3, revision: 2,
      hosts: [{ shipId: 'aegis', systemIds: ['fighter-bay-alpha'] }],
    },
  }).allyRepairs).toBeUndefined();
  expect(sessionFrom('ally-unknown-console-history', {
    ...sessionData(8),
    allyRepairs: {
      cycle: 3, revision: 2,
      hosts: [{ shipId: 'icebreaker', systemIds: ['not-a-damage-card'] }],
    },
  }).allyRepairs).toBeUndefined();
});

it('does not carry malformed IDs from an untrusted session snapshot', () => {
  const session = sessionFrom('safe-session', {
    ...sessionData(8),
    activeRoleIds: ['admiral', 'roles/admiral'],
    activeVesselIds: ['aegis', 'vessels/aegis'],
    ownerUid: 'players/gm1',
    shipNavigationLogs: {
      aegis: [{
        id: 'jump-1', shipId: 'aegis', type: 'self-jump', origin: '0000', destination: '0001',
        occurredAt: 'TURN 1', stardate: '2026.001.0000',
      }, {
        id: 'events/jump-2', shipId: 'vessels/aegis', type: 'self-jump', origin: '0001', destination: '0002',
        occurredAt: 'TURN 2', stardate: '2026.002.0000',
      }],
    },
    unrestAlerts: {
      aegis: { shipId: 'ships/aegis', shipName: 'AEGIS', targetGmInstanceIds: [], createdAt: 'TURN 1' },
    },
    populationAlerts: {
      aegis: { shipId: 'ships/aegis', shipName: 'AEGIS', targetGmInstanceIds: [], population: 1, createdAt: 'TURN 1' },
    },
    shuttleDockings: [{ shuttleId: 'shuttles/starlight', shipId: 'aegis', dockedAt: 'TURN 1' }],
    shuttleVisitLog: [{
      id: 'events/visit-1', shuttleId: 'starlight', shipId: 'aegis', action: 'docked', occurredAt: 'TURN 1',
    }],
  });

  expect(session.activeRoleIds).toEqual([]);
  expect(session.activeVesselIds).toEqual([]);
  expect(session.ownerUid).toBeUndefined();
  expect(session.shipNavigationLogs).toBeUndefined();
  expect(session.unrestAlerts).toEqual({});
  expect(session.populationAlerts).toEqual({});
  expect(session.shuttleDockings).not.toEqual(expect.arrayContaining([
    expect.objectContaining({ shuttleId: 'shuttles/starlight' }),
  ]));
  expect(session.shuttleVisitLog).not.toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'events/visit-1' }),
  ]));
});

it('fails closed for malformed canonical vessels while preserving absent legacy fallback', () => {
  const malformedOnly = sessionFrom('malformed-vessels-only', {
    ...sessionData(20),
    activeVesselIds: ['vessels/aegis'],
  });
  const mixedMalformed = sessionFrom('mixed-malformed-vessels', {
    ...sessionData(20),
    activeVesselIds: ['aegis', 'vessels/capybara'],
  });
  const nonArray = sessionFrom('non-array-vessels', {
    ...sessionData(20),
    activeVesselIds: { capybara: true },
  });
  const legacyAbsent = sessionFrom('legacy-absent-vessels', sessionData(20));

  expect(malformedOnly.activeVesselIds).toEqual([]);
  expect(mixedMalformed.activeVesselIds).toEqual([]);
  expect(nonArray.activeVesselIds).toEqual([]);
  expect(legacyAbsent.activeVesselIds).toBeUndefined();
  expect(activeFleetShipIds(malformedOnly.activeRoleIds, malformedOnly.activeVesselIds)).toEqual([]);
  expect(activeFleetShipIds(mixedMalformed.activeRoleIds, mixedMalformed.activeVesselIds)).toEqual([]);
  expect(activeFleetShipIds(nonArray.activeRoleIds, nonArray.activeVesselIds)).toEqual([]);
  expect(activeFleetShipIds(legacyAbsent.activeRoleIds, legacyAbsent.activeVesselIds))
    .toContain('capybara');
});

it('adds missing legacy SNN state without replacing stored docking or visit history', () => {
  const oldDocking = {
    shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'SESSION START',
  };
  const oldVisit = {
    id: 'starlight-initial-aegis-docking', shuttleId: 'starlight', shipId: 'aegis',
    action: 'docked', occurredAt: 'SESSION START',
  };
  const session = sessionFrom('legacy-11', {
    ...sessionData(11),
    shuttleDockings: [oldDocking],
    shuttleVisitLog: [oldVisit],
  });

  expect(session.shuttleDockings).toEqual(expect.arrayContaining([
    oldDocking,
    expect.objectContaining({ shuttleId: 'snn-press-shuttle', shipId: 'aegis' }),
  ]));
  expect(session.shuttleVisitLog).toEqual(expect.arrayContaining([
    oldVisit,
    expect.objectContaining({ shuttleId: 'snn-press-shuttle', shipId: 'aegis' }),
  ]));
});

it('preserves a valid nondefault SNN docking and visit history', () => {
  const storedDocking = {
    shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'TURN 3',
  };
  const storedVisit = {
    id: 'snn-visit-3', shuttleId: 'snn-press-shuttle', shipId: 'aegis',
    action: 'docked', occurredAt: 'TURN 3',
  };
  const session = sessionFrom('legacy-visit', {
    ...sessionData(20),
    shuttleDockings: [storedDocking],
    shuttleVisitLog: [storedVisit],
  });

  expect(session.shuttleDockings).toEqual([storedDocking]);
  expect(session.shuttleVisitLog).toEqual([storedVisit]);
});

it('hydrates the canonical setup tuple and derived vessels for reconnect consumers', () => {
  const session = sessionFrom('canonical-setup', {
    ...sessionData(8),
    chartId: 'B',
    expansion: 'base',
    turnLimit: 7,
    dioneEnabled: true,
    capybaraEnabled: false,
    setupRevision: 3,
    setup: {
      playerCount: 8,
      chartId: 'B',
      expansion: 'base',
      turnLimit: 7,
      dioneEnabled: true,
      capybaraEnabled: false,
      activeRoleIds: sessionData(8).activeRoleIds,
      activeVesselIds: ['aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
    },
    activeVesselIds: ['aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
  }) as GameSession & {
    setup: { playerCount: number; chartId: string; expansion: string; turnLimit: number };
    activeVesselIds: readonly string[];
  };

  expect(session.setup).toMatchObject({
    playerCount: 8,
    chartId: 'B',
    expansion: 'base',
    turnLimit: 7,
  });
  expect(session.activeVesselIds).toEqual([
    'aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124',
  ]);
});

it('projects normalized dual-lane GM responsibilities from the server projection', async () => {
  const onInstances = vi.fn();
  mockGmInstanceProjection([{
    id: 'bridge', sessionId: 's1', uid: 'gm1', name: 'Bridge', deviceLabel: 'Chrome',
    responsibilities: ['main', 'assistant'], responsibility: 'main',
    claimedAt: '2026-09-08T19:00:00.000Z',
  }]);
  vi.mocked(onSnapshot).mockImplementation(((_query: unknown, optionsOrCallback: unknown,
    callbackOrError: unknown) => {
    const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : callbackOrError;
    (callback as (snapshot: unknown) => void)({
      docs: [{
        id: 'bridge',
        data: () => ({
          uid: 'gm1', name: 'Bridge', deviceLabel: 'Chrome',
          responsibilities: ['main', 'assistant'], responsibility: 'main',
          claimedAt: '2026-09-08T19:00:00.000Z',
        }),
      }],
    });
    return vi.fn();
  }) as never);

  const stop = subscribeGmInstances('s1', onInstances, vi.fn());
  await vi.waitFor(() => expect(onInstances).toHaveBeenCalled());

  expect(onInstances).toHaveBeenCalledWith([
    expect.objectContaining({
      id: 'bridge',
      responsibility: 'main',
      responsibilities: ['main', 'assistant'],
    }),
  ]);
  stop();
});

it('projects a sole legacy GM responsibility into both canonical lanes from the server projection', async () => {
  const onInstances = vi.fn();
  mockGmInstanceProjection([{
    id: 'bridge', sessionId: 's1', uid: 'gm1', name: 'Bridge', deviceLabel: 'Chrome',
    responsibilities: ['main', 'assistant'], responsibility: 'assistant',
    claimedAt: '2026-09-08T19:00:00.000Z',
  }]);
  vi.mocked(onSnapshot).mockImplementation(((_query: unknown, optionsOrCallback: unknown,
    callbackOrError: unknown) => {
    const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : callbackOrError;
    (callback as (snapshot: unknown) => void)({
      docs: [{
        id: 'bridge',
        data: () => ({
          uid: 'gm1', name: 'Bridge', deviceLabel: 'Chrome',
          responsibility: 'assistant', claimedAt: '2026-09-08T19:00:00.000Z',
        }),
      }],
    });
    return vi.fn();
  }) as never);

  const stop = subscribeGmInstances('s1', onInstances, vi.fn());
  await vi.waitFor(() => expect(onInstances).toHaveBeenCalled());

  expect(onInstances).toHaveBeenCalledWith([
    expect.objectContaining({
      id: 'bridge',
      responsibility: 'assistant',
      responsibilities: ['main', 'assistant'],
    }),
  ]);
  stop();
});

it('parses and monotonically subscribes to the facilitator current rule call', () => {
  const onCall = vi.fn();
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callbackOrError: unknown) => {
    const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : callbackOrError;
    (callback as (snapshot: unknown) => void)({
      exists: () => true,
      data: () => ({
        type: 'facilitator-rule-call', sessionId: 's1', callId: 'call-1', revision: 2,
        ambiguity: 'Question', source: 'Reference', decision: 'Decision',
        audience: 'selected-player', recipientUid: 'u2', actorUid: 'gm1',
        createdAt: '2026-09-13T00:00:00.000Z', label: 'FACILITATOR RULE CALL',
      }),
      metadata: { fromCache: false },
    });
    (callback as (snapshot: unknown) => void)({
      exists: () => true,
      data: () => ({
        type: 'facilitator-rule-call', sessionId: 's1', callId: 'call-old', revision: 1,
        ambiguity: 'Old', source: 'Old', decision: 'Old',
        audience: 'gm-only', actorUid: 'gm1',
        createdAt: '2026-09-13T00:00:00.000Z', label: 'FACILITATOR RULE CALL',
      }),
      metadata: { fromCache: false },
    });
    return vi.fn();
  }) as never);

  const stop = subscribeGmFacilitatorRuleCall('s1', onCall);
  expect(onCall).toHaveBeenCalledTimes(1);
  expect(onCall).toHaveBeenCalledWith(expect.objectContaining({ callId: 'call-1', revision: 2 }));
  stop();
});

it('preserves valid facilitator timestamps and does not invent missing rule-call time', () => {
  const { callbacks } = captureSessionListener();
  const onCall = vi.fn();
  subscribeGmFacilitatorRuleCall('s1', onCall);
  const base = {
    type: 'facilitator-rule-call', sessionId: 's1', ambiguity: 'Question', source: 'Reference',
    decision: 'Decision', audience: 'gm-only', actorUid: 'gm1', label: 'FACILITATOR RULE CALL',
  };
  callbacks[0]?.({ exists: () => true, data: () => ({ ...base, callId: 'call-valid', revision: 1, createdAt: timestamp(1767225600, 0) }) });
  expect(onCall).toHaveBeenLastCalledWith(expect.objectContaining({
    callId: 'call-valid', createdAt: '2026-01-01T00:00:00.000Z',
  }));
  callbacks[0]?.({ exists: () => true, data: () => ({ ...base, callId: 'call-missing', revision: 2 }) });
  expect(onCall.mock.lastCall?.[0]).not.toHaveProperty('createdAt');
  callbacks[0]?.({ exists: () => true, data: () => ({ ...base, callId: 'call-invalid', revision: 3, createdAt: '2026-02-30T00:00:00.000Z' }) });
  expect(onCall.mock.lastCall?.[0]).not.toHaveProperty('createdAt');
  callbacks[0]?.({ exists: () => true, data: () => ({
    ...base, callId: 'call-malformed', revision: 4, createdAt: { toDate: () => { throw new Error('malformed timestamp'); } },
  }) });
  expect(onCall.mock.lastCall?.[0]).not.toHaveProperty('createdAt');
  callbacks[0]?.({ exists: () => true, data: () => ({
    ...base, callId: 'call-forged', revision: 5,
    createdAt: { toDate: () => ({ getTime: () => 0, toISOString: () => ({ forged: true }) }) },
  }) });
  expect(onCall.mock.lastCall?.[0]).not.toHaveProperty('createdAt');
});

it('drops malformed GM identities without throwing or leaving a stale projection', async () => {
  const { callbacks } = captureSessionListener();
  const onInstances = vi.fn();
  const onError = vi.fn();
  mockGmInstanceProjection([{
    id: 'good', sessionId: 's1', uid: 'gm2', name: 'Good', deviceLabel: 'Chrome',
    claimedAt: '2026-09-08T19:00:00.000Z',
  }]);
  const stop = subscribeGmInstances('s1', onInstances, onError);

  expect(() => callbacks[0]?.({
    metadata: { fromCache: false },
    docs: [{
      id: 'bad',
      data: () => ({ uid: 'players/gm1', name: 'Bad', deviceLabel: 'Chrome' }),
    }, {
      id: 'good',
      data: () => ({ uid: 'gm2', name: 'Good', deviceLabel: 'Chrome' }),
    }],
  })).not.toThrow();

  expect(onError).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(onInstances).toHaveBeenCalled());
  expect(onInstances).toHaveBeenCalledWith([expect.objectContaining({ id: 'good', uid: 'gm2' })]);
  stop();
});

it('never publishes raw stale claims from the realtime collection', async () => {
  const { callbacks } = captureSessionListener();
  const onInstances = vi.fn();
  mockGmInstanceProjection([{
    id: 'live', sessionId: 's1', uid: 'gm1', name: 'Live', deviceLabel: 'Chrome',
    claimedAt: '2026-09-08T19:00:00.000Z',
  }]);
  const stop = subscribeGmInstances('s1', onInstances, vi.fn());

  callbacks[0]?.({
    metadata: { fromCache: false },
    docs: [{
      id: 'stale',
      data: () => ({ uid: 'gm2', connected: false, name: 'Stale', deviceLabel: 'Old tablet' }),
    }],
  });

  await vi.waitFor(() => expect(onInstances).toHaveBeenCalled());
  expect(onInstances).toHaveBeenLastCalledWith([
    expect.objectContaining({ id: 'live', uid: 'gm1' }),
  ]);
  expect(onInstances).not.toHaveBeenCalledWith([
    expect.objectContaining({ id: 'stale', uid: 'gm2' }),
  ]);
  stop();
});

it('hydrates stable seat role ids without treating Press as a core seat', () => {
  const onSeats = vi.fn();
  let snapshotNumber = 0;
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callbackOrError: unknown) => {
    const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : callbackOrError;
    snapshotNumber += 1;
    if (snapshotNumber === 3) {
      (callback as (snapshot: unknown) => void)({
        docs: [{
          id: 'admiral',
          data: () => ({
            roleId: 'admiral', label: 'AEGIS // Admiral', factionId: 'aegis',
            status: 'open', holderUid: null, claimedAt: null,
          }),
        }, {
          id: 'press-officer',
          data: () => ({
            roleId: 'press-officer', label: 'SNN // Press Officer', factionId: 'press',
            status: 'open', holderUid: null, claimedAt: null,
          }),
        }],
      });
    } else {
      (callback as (snapshot: unknown) => void)({
        exists: () => true,
        id: 's1',
        data: () => ({}),
        get: () => undefined,
      });
    }
    return vi.fn();
  }) as never);

  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats, onError: vi.fn(),
  });

  expect(onSeats).toHaveBeenCalledWith(expect.arrayContaining([
    expect.objectContaining({ id: 'admiral', label: 'AEGIS // Admiral', roleId: 'admiral' }),
  ]));
  expect(onSeats.mock.calls[0]?.[0]).not.toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'press-officer' }),
  ]));
});

it('hydrates only the current player loyalty and a GM-visible setup receipt after reconnect', () => {
  const onPrivateLoyalty = vi.fn();
  const onSetupReceipt = vi.fn();
  let listener = 0;
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callbackOrError: unknown) => {
    const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : callbackOrError;
    listener += 1;
    if (listener === 3) {
      (callback as (snapshot: unknown) => void)({ docs: [] });
    } else if (listener === 4) {
      (callback as (snapshot: unknown) => void)({
        exists: () => true,
        get: (field: string) => field === 'payload'
          ? { type: 'loyalty', kind: 'fleet-loyalist', suspicion: 5 }
          : undefined,
      });
    } else if (listener === 5) {
      (callback as (snapshot: unknown) => void)({
        docs: [{
          get: (field: string) => field === 'payload'
            ? {
              type: 'setup-receipt', source: 'routine-start', playerCount: 8,
              mode: 'base', rosterIds: ['admiral'], pressEligibility: {}, excludedGmCount: 1,
              wolfCount: 1, wolfRule: 'one-wolf-at-8-13', selectedWolfRoleIds: ['admiral'],
              eligibleRoleIds: ['admiral'], orderedModifiers: [], resultCount: 8,
              loyaltySource: 'automatic-default', request: {}, expectedSetupRevision: 0,
              committedSetupRevision: 1, actorUid: 'u1', serverTime: '2026-09-09T00:00:00.000Z',
              event: 'game-started',
            } : undefined,
        }],
      });
    } else {
      (callback as (snapshot: unknown) => void)({
        exists: () => true,
        id: 's1',
        data: () => ({}),
        get: () => undefined,
      });
    }
    return vi.fn();
  }) as never);

  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
    onPrivateLoyalty, onSetupReceipt, onError: vi.fn(),
  });

  expect(onPrivateLoyalty).toHaveBeenCalledWith({ kind: 'fleet-loyalist', suspicion: 5 });
  expect(onSetupReceipt).toHaveBeenCalledWith(expect.objectContaining({
    source: 'routine-start', committedSetupRevision: 1,
  }));
});

it('hydrates the server-owned Android proof disclosure marker only for the current player', () => {
  const { callbacks } = captureSessionListener();
  const onPrivateLoyalty = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
    onPrivateLoyalty, onError: vi.fn(),
  });

  callbacks[3]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'android', suspicion: null, proofRevealed: true }),
  });

  expect(onPrivateLoyalty).toHaveBeenLastCalledWith({
    kind: 'android', suspicion: null, proofRevealed: true,
  });
});

it.each(['permission-denied', 'not-found'] as const)(
  'hydrates only the current Wolf Cult intelligence projection and clears it on terminal access loss (%s)',
  (code) => {
    const { callbacks, errors } = captureSessionListener();
    const onWolfCultIntelligence = vi.fn();
    subscribeSessionState('s1', 'u1', {
      onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
      onPrivateLoyalty: vi.fn(), onWolfCultIntelligence, onError: vi.fn(),
    });

    callbacks[4]?.({
      metadata: { fromCache: false },
      exists: () => true,
      data: () => ({
        type: 'wolf-cult-intelligence', sessionId: 's1', recipientUid: 'u1',
        visibleToUids: ['u1'], revision: 2,
        fortressCoordinate: '4454', suppliesCoordinate: '1964',
        agentUid: 'u3', codeWord: 'NIGHTFALL', label: 'WOLF INTEL',
      }),
    });
    expect(onWolfCultIntelligence).toHaveBeenLastCalledWith(expect.objectContaining({
      recipientUid: 'u1', fortressCoordinate: '4454', codeWord: 'NIGHTFALL',
    }));

    callbacks[4]?.({
      metadata: { fromCache: false },
      exists: () => true,
      data: () => ({
        type: 'wolf-cult-intelligence', sessionId: 's1', recipientUid: 'u1',
        visibleToUids: ['u1'], revision: 1,
        fortressCoordinate: '0000', suppliesCoordinate: '5143',
        agentUid: 'u3', codeWord: 'STALE', label: 'WOLF INTEL',
      }),
    });
    expect(onWolfCultIntelligence).toHaveBeenLastCalledWith(expect.objectContaining({
      revision: 2, codeWord: 'NIGHTFALL',
    }));

    errors[4]?.({ code });
    expect(onWolfCultIntelligence).toHaveBeenLastCalledWith(null);
    callbacks[4]?.({
      metadata: { fromCache: false }, exists: () => true,
      data: () => ({
        type: 'wolf-cult-intelligence', sessionId: 'other-session', recipientUid: 'u1',
        visibleToUids: ['u1'], revision: 2,
        fortressCoordinate: '4454', suppliesCoordinate: '1964',
        agentUid: 'u3', codeWord: 'STALE', label: 'WOLF INTEL',
      }),
    });
    expect(onWolfCultIntelligence).toHaveBeenLastCalledWith(null);
  },
);

// #645: the Cult card names the other Wolf agent as the server recorded them at delivery.
it.each([
  ['a name and role', { agentDisplayName: 'Bea', agentRoleId: 'icebreaker-miner' },
    { agentDisplayName: 'Bea', agentRoleId: 'icebreaker-miner' }],
  ['no name', { agentDisplayName: null, agentRoleId: 'icebreaker-miner' },
    { agentDisplayName: null, agentRoleId: 'icebreaker-miner' }],
  ['an older card without either', {}, { agentDisplayName: null, agentRoleId: null }],
  ['an unknown role and an overlong name', { agentDisplayName: 'x'.repeat(41), agentRoleId: 'not-a-role' },
    { agentDisplayName: null, agentRoleId: null }],
] as const)('reads the other Wolf agent on the Cult card with %s', (_label, fields, expected) => {
  const { callbacks } = captureSessionListener();
  const onWolfCultIntelligence = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
    onPrivateLoyalty: vi.fn(), onWolfCultIntelligence, onError: vi.fn(),
  });

  callbacks[4]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-cult-intelligence', sessionId: 's1', recipientUid: 'u1',
      visibleToUids: ['u1'], revision: 1,
      fortressCoordinate: '4454', suppliesCoordinate: '1964',
      agentUid: 'u3', codeWord: 'NIGHTFALL', label: 'WOLF INTEL', ...fields,
    }),
  });

  expect(onWolfCultIntelligence).toHaveBeenLastCalledWith(expect.objectContaining({
    agentUid: 'u3', codeWord: 'NIGHTFALL', ...expected,
  }));
});

it('rebinds a same-UID Wolf Cult listener after entitlement arrives and resets its revision floor', () => {
  const { callbacks, errors } = captureSessionListener();
  const onPrivateLoyalty = vi.fn();
  const onWolfCultIntelligence = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
    onPrivateLoyalty, onWolfCultIntelligence, onError: vi.fn(),
  });

  // The initial listener is denied while the player is not yet a Cult holder.
  errors[4]?.({ code: 'permission-denied' });
  expect(onWolfCultIntelligence).toHaveBeenLastCalledWith(null);

  callbacks[3]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'wolf-cult', suspicion: 6 }),
  });
  const rebound = callbacks[5];
  rebound?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-cult-intelligence', sessionId: 's1', recipientUid: 'u1',
      visibleToUids: ['u1'], revision: 1,
      fortressCoordinate: '4454', suppliesCoordinate: '1964',
      agentUid: 'u3', codeWord: 'NIGHTFALL', label: 'WOLF INTEL',
    }),
  });
  expect(onWolfCultIntelligence).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 1 }));

  callbacks[3]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'fleet-loyalist', suspicion: 5 }),
  });
  expect(onWolfCultIntelligence).toHaveBeenLastCalledWith(null);
  rebound?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-cult-intelligence', sessionId: 's1', recipientUid: 'u1',
      visibleToUids: ['u1'], revision: 1,
      fortressCoordinate: '4454', suppliesCoordinate: '1964',
      agentUid: 'u3', codeWord: 'STALE', label: 'WOLF INTEL',
    }),
  });
  expect(onWolfCultIntelligence).toHaveBeenLastCalledWith(null);
});

it('rebinds a same-UID Arbour listener after entitlement arrives and keeps former calls cleared', () => {
  const { callbacks, errors } = captureSessionListener();
  const onPrivateLoyalty = vi.fn();
  const onArbourVision = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
    onPrivateLoyalty, onArbourVision, onError: vi.fn(),
  });

  errors[4]?.({ code: 'not-found' });
  callbacks[3]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'universal-arbour', suspicion: 10 }),
  });
  callbacks[5]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'arbour-vision', sessionId: 's1', recipientUid: 'u1',
      visibleToUids: ['u1'], revision: 1, kind: 'location',
      text: 'The fleet can find safety at the blue system.', label: 'FACILITATOR CALL',
    }),
  });
  expect(onArbourVision).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 1 }));

  callbacks[3]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'fleet-loyalist', suspicion: 5 }),
  });
  expect(onArbourVision).toHaveBeenLastCalledWith(null);
});

it('rebinds a denied same-UID secret listener after the player projection changes', () => {
  const { callbacks, errors } = captureSessionListener();
  const onPrivateLoyalty = vi.fn();
  const onWolfCultIntelligence = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
    onPrivateLoyalty, onWolfCultIntelligence, onError: vi.fn(),
  });

  errors[3]?.({ code: 'permission-denied' });
  expect(onPrivateLoyalty).toHaveBeenLastCalledWith(null);
  expect(onWolfCultIntelligence).toHaveBeenLastCalledWith(null);

  // The server's same-UID player update is the rebind point. The newly
  // attached secret listener can then receive the card and attach the
  // projection listener that had previously terminated.
  callbacks[1]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: (field: string) => field === 'connected' ? true : undefined,
    data: () => ({ role: 'player', assignedRoleId: 'admiral' }),
  });
  callbacks[5]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'wolf-cult', suspicion: 6 }),
  });
  callbacks[6]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-cult-intelligence', sessionId: 's1', recipientUid: 'u1',
      visibleToUids: ['u1'], revision: 1,
      fortressCoordinate: '4454', suppliesCoordinate: '1964',
      agentUid: 'u3', codeWord: 'NIGHTFALL', label: 'WOLF INTEL',
    }),
  });
  expect(onPrivateLoyalty).toHaveBeenLastCalledWith({ kind: 'wolf-cult', suspicion: 6 });
  expect(onWolfCultIntelligence).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 1 }));
});

it('rebinds the denied same-UID Arbour secret path and hydrates a fresh call', () => {
  const { callbacks, errors } = captureSessionListener();
  const onPrivateLoyalty = vi.fn();
  const onArbourVision = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
    onPrivateLoyalty, onArbourVision, onError: vi.fn(),
  });

  errors[3]?.({ code: 'not-found' });
  callbacks[1]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: (field: string) => field === 'connected' ? true : undefined,
    data: () => ({ role: 'player', assignedRoleId: 'admiral' }),
  });
  callbacks[5]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'universal-arbour', suspicion: 10 }),
  });
  callbacks[6]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'arbour-vision', sessionId: 's1', recipientUid: 'u1',
      visibleToUids: ['u1'], revision: 1, kind: 'danger',
      text: 'The outer relay is unsafe.', label: 'FACILITATOR CALL',
    }),
  });
  expect(onPrivateLoyalty).toHaveBeenLastCalledWith({ kind: 'universal-arbour', suspicion: 10 });
  expect(onArbourVision).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 1 }));
});

it('drops Android proof markers from other or malformed loyalty records', () => {
  const { callbacks } = captureSessionListener();
  const onPrivateLoyalty = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
    onPrivateLoyalty, onError: vi.fn(),
  });

  callbacks[3]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'fleet-loyalist', suspicion: 5, proofRevealed: true }),
  });
  expect(onPrivateLoyalty).toHaveBeenLastCalledWith({ kind: 'fleet-loyalist', suspicion: 5 });

  callbacks[3]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'android', suspicion: null, proofRevealed: false }),
  });
  expect(onPrivateLoyalty).toHaveBeenLastCalledWith(null);

  callbacks[3]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'android', suspicion: null, proofRevealed: 'true' }),
  });
  expect(onPrivateLoyalty).toHaveBeenLastCalledWith(null);
  for (const payload of [
    { type: 'secret', kind: 'android', suspicion: null, proofRevealed: true },
    { kind: 'android', suspicion: null, proofRevealed: true },
    { type: 'loyalty', kind: 'android', suspicion: 5, proofRevealed: true },
    { type: 'loyalty', kind: 'android', suspicion: null, partnerUid: 'u2', proofRevealed: true },
  ]) {
    callbacks[3]?.({ metadata: { fromCache: false }, exists: () => true, get: () => payload });
    expect(onPrivateLoyalty).toHaveBeenLastCalledWith(null);
  }

});

it('hydrates only the current UID role brief and clears it when the assignment is invalidated', () => {
  const { callbacks } = captureSessionListener();
  const onPlayer = vi.fn();
  const onRoleBrief = vi.fn();
  const unsubscribe = subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer, onKicked: vi.fn(), onSeats: vi.fn(),
    onRoleBrief, onError: vi.fn(),
  });

  callbacks[1]?.({
    exists: () => true,
    get: (field: string) => field === 'connected' ? true : undefined,
    data: () => ({ role: 'player', assignedRoleId: 'admiral' }),
  });
  callbacks[3]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'role-brief', sessionId: 's1', assignmentUid: 'u1', roleId: 'admiral',
      roleName: 'Admiral', vesselName: 'AEGIS', text: 'Coordinate the fleet.',
      commonRules: 'Keep this private.', ownedCraftIds: ['fighter-wing-alpha'], setupRevision: 2,
      voyage33Motivation: 'Support Voyage 33-0 privately.',
    }),
  });
  expect(onRoleBrief).toHaveBeenCalledWith(expect.objectContaining({
    assignmentUid: 'u1', roleId: 'admiral', ownedCraftIds: ['fighter-wing-alpha'], setupRevision: 2,
    voyage33Motivation: 'Support Voyage 33-0 privately.',
  }));

  callbacks[3]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'role-brief', sessionId: 's1', assignmentUid: 'u2', roleId: 'admiral',
      roleName: 'Admiral', vesselName: 'AEGIS', text: 'Foreign.',
      commonRules: 'Keep this private.', setupRevision: 2,
    }),
  });
  expect(onRoleBrief).toHaveBeenLastCalledWith(null);

  unsubscribe();
  expect(onRoleBrief).toHaveBeenLastCalledWith(null);
});

// #670: the rules refuse a listen on an own brief that does not exist yet, so
// a player who joins in the lobby loses the brief listener before casting.
// The player's own assignment change is the safe point to listen again.
function captureBriefListeners() {
  // Other tests in this file rely on the reference shape left by earlier
  // ones, so hand back whatever implementation was there before.
  const previousDoc = vi.mocked(doc).getMockImplementation();
  const restoreDoc = () => {
    if (previousDoc) vi.mocked(doc).mockImplementation(previousDoc);
    else vi.mocked(doc).mockReset();
  };
  vi.mocked(doc).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
  const listeners: Array<{
    readonly path: string;
    readonly next: (snapshot: unknown) => void;
    readonly fail: (error: unknown) => void;
    readonly stop: ReturnType<typeof vi.fn>;
  }> = [];
  vi.mocked(onSnapshot).mockImplementation(((reference: { path?: string } | undefined,
    optionsOrCallback: unknown, callbackOrError: unknown, error?: unknown) => {
    const next = typeof optionsOrCallback === 'function' ? optionsOrCallback : callbackOrError;
    const fail = typeof optionsOrCallback === 'function' ? callbackOrError : error;
    const stop = vi.fn();
    listeners.push({
      path: reference?.path ?? '',
      next: next as (snapshot: unknown) => void,
      fail: (fail as ((error: unknown) => void) | undefined) ?? (() => undefined),
      stop,
    });
    return stop;
  }) as never);
  const all = (path: string) => listeners.filter((listener) => listener.path === path);
  const latest = (path: string) => all(path).at(-1);
  const player = (fields: Record<string, unknown>, fromCache = false) => latest('sessions/s1/players/u1')?.next({
    metadata: { fromCache },
    exists: () => true,
    get: (field: string) => field === 'connected' ? true : fields[field],
    data: () => ({ role: 'player', connected: true, ...fields }),
  });
  const brief = (roleId: string, roleName: string) => ({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'role-brief', sessionId: 's1', assignmentUid: 'u1', visibleToUids: ['u1'], roleId,
      roleName, vesselName: 'Wolf Armada', text: `${roleName} brief.`,
      commonRules: 'Keep this private.', setupRevision: 1,
    }),
  });
  return { all, latest, player, brief, restoreDoc };
}

it('delivers a lobby-joined player\'s role brief once it is dealt, without a reload', () => {
  const { all, latest, player, brief, restoreDoc } = captureBriefListeners();
  const briefPath = 'sessions/s1/roleBriefs/u1';
  const onRoleBrief = vi.fn();
  let stop: () => void = () => undefined;
  try {
    stop = subscribeSessionState('s1', 'u1', {
      onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
      onRoleBrief, onError: vi.fn(),
    });
    player({ assignedRoleId: null });
    // No brief exists in the lobby, so the rules refuse the own-brief listen.
    latest(briefPath)?.fail({ code: 'permission-denied' });
    expect(onRoleBrief).toHaveBeenLastCalledWith(null);

    // Presence refreshes that leave the assignment alone open nothing new.
    player({ assignedRoleId: null, lastSeenAt: 'later' });
    const listensBeforeCasting = all(briefPath).length;

    // Casting deals the brief and the assignment together.
    player({ assignedRoleId: 'shepherd-scientist' });
    expect(all(briefPath).length).toBe(listensBeforeCasting + 1);
    latest(briefPath)?.next(brief('shepherd-scientist', 'Scientist'));
    expect(onRoleBrief).toHaveBeenLastCalledWith(expect.objectContaining({
      assignmentUid: 'u1', roleId: 'shepherd-scientist',
    }));

    // A live brief listener is not restarted by later player updates.
    player({ assignedRoleId: 'shepherd-scientist', lastSeenAt: 'later' });
    expect(all(briefPath).length).toBe(listensBeforeCasting + 1);

    stop();
    expect(latest(briefPath)?.stop).toHaveBeenCalled();
  } finally {
    // An aborted test must not leave a live subscription for the next one.
    stop();
    restoreDoc();
  }
});

it('delivers a replacement role brief to a player already on the page, without a reload', () => {
  const { all, latest, player, brief, restoreDoc } = captureBriefListeners();
  const briefPath = 'sessions/s1/roleBriefs/u1';
  const onRoleBrief = vi.fn();
  let stop: () => void = () => undefined;
  try {
    stop = subscribeSessionState('s1', 'u1', {
      onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
      onRoleBrief, onError: vi.fn(),
    });
    player({ assignedRoleId: 'shepherd-scientist' });
    latest(briefPath)?.next(brief('shepherd-scientist', 'Scientist'));
    expect(onRoleBrief).toHaveBeenLastCalledWith(expect.objectContaining({ roleId: 'shepherd-scientist' }));

    // While the facilitator re-roles the player, the rules refuse the brief.
    player({ assignedRoleId: 'shepherd-scientist', replacementStatus: 'awaiting-re-role' });
    latest(briefPath)?.fail({ code: 'permission-denied' });
    expect(onRoleBrief).toHaveBeenLastCalledWith(null);
    const listensWhileAwaiting = all(briefPath).length;
    player({ assignedRoleId: 'shepherd-scientist', replacementStatus: 'awaiting-re-role', lastSeenAt: 'later' });
    expect(all(briefPath).length).toBe(listensWhileAwaiting);

    // The replacement assigns the Wolf Commander and its brief together.
    player({ assignedRoleId: 'shepherd-scientist', replacementRoleId: 'wolf-commander', replacementStatus: null });
    expect(all(briefPath).length).toBe(listensWhileAwaiting + 1);
    latest(briefPath)?.next(brief('wolf-commander', 'Wolf Commander'));
    expect(onRoleBrief).toHaveBeenLastCalledWith(expect.objectContaining({
      assignmentUid: 'u1', roleId: 'wolf-commander',
    }));

    stop();
    expect(latest(briefPath)?.stop).toHaveBeenCalled();
    expect(onRoleBrief).toHaveBeenLastCalledWith(null);
  } finally {
    // An aborted test must not leave a live subscription for the next one.
    stop();
    restoreDoc();
  }
});

// Characterization tests added at the #670 risk review (S1). Each pins one
// safeguard of the brief-listener restart that the first two tests left free.
function subscribeBriefOnly(onRoleBrief: ReturnType<typeof vi.fn>, onError: ReturnType<typeof vi.fn>) {
  return subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onRoleBrief, onError,
  });
}

it('reports only the first brief refusal as a listener error; a restarted refusal stays quiet', () => {
  const { latest, player, restoreDoc } = captureBriefListeners();
  const briefPath = 'sessions/s1/roleBriefs/u1';
  const onError = vi.fn();
  let stop: () => void = () => undefined;
  try {
    stop = subscribeBriefOnly(vi.fn(), onError);
    // The first listen's refusal keeps its existing report.
    latest(briefPath)?.fail({ code: 'permission-denied' });
    expect(onError).toHaveBeenCalledTimes(1);

    // A restarted listen that is refused is the expected "not dealt yet" and
    // must not take the whole session out of live.
    player({ assignedRoleId: null });
    latest(briefPath)?.fail({ code: 'permission-denied' });
    expect(onError).toHaveBeenCalledTimes(1);

    // Any other failure of a restarted listen still reports.
    player({ assignedRoleId: 'shepherd-scientist' });
    latest(briefPath)?.fail({ code: 'unavailable' });
    expect(onError).toHaveBeenCalledTimes(2);
  } finally {
    stop();
    restoreDoc();
  }
});

it('stops a refused brief listener when it restarts and ignores that listener\'s late snapshots', () => {
  const { latest, player, brief, restoreDoc } = captureBriefListeners();
  const briefPath = 'sessions/s1/roleBriefs/u1';
  const onRoleBrief = vi.fn();
  let stop: () => void = () => undefined;
  try {
    stop = subscribeBriefOnly(onRoleBrief, vi.fn());
    player({ assignedRoleId: null });
    const refused = latest(briefPath);
    refused?.fail({ code: 'permission-denied' });
    player({ assignedRoleId: 'shepherd-scientist' });
    const restarted = latest(briefPath);
    expect(restarted).not.toBe(refused);
    expect(refused?.stop).toHaveBeenCalled();

    onRoleBrief.mockClear();
    refused?.next(brief('wolf-commander', 'Wolf Commander'));
    expect(onRoleBrief).not.toHaveBeenCalled();
    restarted?.next(brief('shepherd-scientist', 'Scientist'));
    expect(onRoleBrief).toHaveBeenLastCalledWith(expect.objectContaining({ roleId: 'shepherd-scientist' }));
  } finally {
    stop();
    restoreDoc();
  }
});

it('opens no brief listener for a cached player snapshot, only for the server one', () => {
  const { all, latest, player, restoreDoc } = captureBriefListeners();
  const briefPath = 'sessions/s1/roleBriefs/u1';
  let stop: () => void = () => undefined;
  try {
    stop = subscribeBriefOnly(vi.fn(), vi.fn());
    player({ assignedRoleId: null });
    latest(briefPath)?.fail({ code: 'permission-denied' });
    const listens = all(briefPath).length;

    player({ assignedRoleId: 'shepherd-scientist' }, true);
    expect(all(briefPath).length).toBe(listens);
    player({ assignedRoleId: 'shepherd-scientist' });
    expect(all(briefPath).length).toBe(listens + 1);
  } finally {
    stop();
    restoreDoc();
  }
});

// #670 review N1: a restarted listen can be refused for the assignment it
// started under after a newer assignment (dealt with its brief) has already
// arrived. That refusal is stale and must not leave the listener dead.
it('listens again when a restarted brief listen is refused after a newer assignment arrived', () => {
  const { all, latest, player, brief, restoreDoc } = captureBriefListeners();
  const briefPath = 'sessions/s1/roleBriefs/u1';
  const onRoleBrief = vi.fn();
  const onError = vi.fn();
  let stop: () => void = () => undefined;
  try {
    stop = subscribeBriefOnly(onRoleBrief, onError);
    player({ assignedRoleId: null });
    const refused = latest(briefPath);
    refused?.fail({ code: 'permission-denied' });
    // Casting restarts the listen under the Scientist assignment.
    player({ assignedRoleId: 'shepherd-scientist' });
    const inFlight = latest(briefPath);
    expect(inFlight).not.toBe(refused);
    // A replacement commits with its brief before that listen is answered,
    // and the listen is then refused for the assignment it started under.
    player({ assignedRoleId: 'shepherd-scientist', replacementRoleId: 'wolf-commander', replacementStatus: null });
    const listensBeforeRefusal = all(briefPath).length;
    inFlight?.fail({ code: 'permission-denied' });

    expect(all(briefPath).length).toBe(listensBeforeRefusal + 1);
    latest(briefPath)?.next(brief('wolf-commander', 'Wolf Commander'));
    expect(onRoleBrief).toHaveBeenLastCalledWith(expect.objectContaining({ roleId: 'wolf-commander' }));
    expect(onError).toHaveBeenCalledTimes(1);

    // Still bounded: a presence refresh on the same assignment opens nothing.
    player({ assignedRoleId: 'shepherd-scientist', replacementRoleId: 'wolf-commander', replacementStatus: null, lastSeenAt: 'later' });
    expect(all(briefPath).length).toBe(listensBeforeRefusal + 1);
  } finally {
    stop();
    restoreDoc();
  }
});

// Characterization tests added at the #670 round-2 review (S3): a restarted
// listen refused under the assignment that is still current must not listen
// again, or every such player would loop through refused listens.
it('opens no further listen when a GM device\'s restarted brief listen is refused', () => {
  const { all, latest, player, restoreDoc } = captureBriefListeners();
  const briefPath = 'sessions/s1/roleBriefs/u1';
  const onError = vi.fn();
  let stop: () => void = () => undefined;
  try {
    stop = subscribeBriefOnly(vi.fn(), onError);
    // A GM never has a brief: the first listen is refused before the first
    // player snapshot, which then restarts it once.
    latest(briefPath)?.fail({ code: 'permission-denied' });
    player({ role: 'gm' });
    const listens = all(briefPath).length;
    latest(briefPath)?.fail({ code: 'permission-denied' });

    expect(all(briefPath).length).toBe(listens);
    expect(onError).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    restoreDoc();
  }
});

it('opens no further listen when a player awaiting re-role has their restarted brief listen refused', () => {
  const { all, latest, player, brief, restoreDoc } = captureBriefListeners();
  const briefPath = 'sessions/s1/roleBriefs/u1';
  const onError = vi.fn();
  let stop: () => void = () => undefined;
  try {
    stop = subscribeBriefOnly(vi.fn(), onError);
    player({ assignedRoleId: null });
    latest(briefPath)?.fail({ code: 'permission-denied' });
    player({ assignedRoleId: 'shepherd-scientist' });
    latest(briefPath)?.next(brief('shepherd-scientist', 'Scientist'));
    // The re-role withdraws the brief; the refusal is for the Scientist
    // listen, so one listen opens for the awaiting assignment.
    player({ assignedRoleId: 'shepherd-scientist', replacementStatus: 'awaiting-re-role' });
    latest(briefPath)?.fail({ code: 'permission-denied' });
    const listens = all(briefPath).length;
    // That listen is refused under the assignment that is still current.
    latest(briefPath)?.fail({ code: 'permission-denied' });

    expect(all(briefPath).length).toBe(listens);
    expect(onError).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    restoreDoc();
  }
});

// Characterization test added at the #670 round-2 review (N8): an error that
// arrives late from a superseded brief listener belongs to no current listen.
it('ignores a late error from a superseded brief listener', () => {
  const { all, latest, player, brief, restoreDoc } = captureBriefListeners();
  const briefPath = 'sessions/s1/roleBriefs/u1';
  const onRoleBrief = vi.fn();
  const onError = vi.fn();
  let stop: () => void = () => undefined;
  try {
    stop = subscribeBriefOnly(onRoleBrief, onError);
    player({ assignedRoleId: null });
    const superseded = latest(briefPath);
    superseded?.fail({ code: 'permission-denied' });
    player({ assignedRoleId: 'shepherd-scientist' });
    const live = latest(briefPath);
    live?.next(brief('shepherd-scientist', 'Scientist'));
    const listens = all(briefPath).length;

    superseded?.fail({ code: 'permission-denied' });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onRoleBrief).toHaveBeenLastCalledWith(expect.objectContaining({ roleId: 'shepherd-scientist' }));
    // Nothing was marked broken: a later assignment change leaves the live
    // listener alone, and it still delivers.
    player({ assignedRoleId: 'shepherd-scientist', replacementRoleId: 'wolf-commander', replacementStatus: null });
    expect(all(briefPath).length).toBe(listens);
    live?.next(brief('wolf-commander', 'Wolf Commander'));
    expect(onRoleBrief).toHaveBeenLastCalledWith(expect.objectContaining({ roleId: 'wolf-commander' }));
  } finally {
    stop();
    restoreDoc();
  }
});

// #671: the Press holder's brief is dealt by startGame, which changes no field
// on their player record (claiming the Press already cleared assignedRoleId).
// The session reaching play is the only signal that the brief now exists.
function pressSessionSnapshot(phase: string, seconds: number) {
  const data = {
    name: 'Table one', joinCode: '4821', phase, ownerUid: 'gm1',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  return {
    metadata: { fromCache: false }, exists: () => true, id: 's1',
    updateTime: { seconds, nanoseconds: 0 },
    data: () => data, get: (field: string) => (data as Record<string, unknown>)[field],
  };
}

it('delivers the Press holder\'s brief when the game starts, with one restarted listen and no reload', () => {
  const { all, latest, player, brief, restoreDoc } = captureBriefListeners();
  const briefPath = 'sessions/s1/roleBriefs/u1';
  const onRoleBrief = vi.fn();
  const onError = vi.fn();
  let stop: () => void = () => undefined;
  try {
    stop = subscribeBriefOnly(onRoleBrief, onError);
    latest('sessions/s1')?.next(pressSessionSnapshot('lobby', 100));
    player({ assignedRoleId: null, activeConsoleRoleId: 'press-officer' });
    // Nothing is dealt in the lobby, so the rules refuse the own-brief listen.
    latest(briefPath)?.fail({ code: 'permission-denied' });
    expect(onRoleBrief).toHaveBeenLastCalledWith(null);
    player({ assignedRoleId: null, activeConsoleRoleId: 'press-officer', lastSeenAt: 'later' });
    latest('sessions/s1')?.next(pressSessionSnapshot('lobby', 101));
    const listensBeforeStart = all(briefPath).length;

    // startGame deals the brief and moves the session into play together.
    latest('sessions/s1')?.next(pressSessionSnapshot('active', 102));
    expect(all(briefPath).length).toBe(listensBeforeStart + 1);
    latest(briefPath)?.next(brief('press-officer', 'Press Officer'));
    expect(onRoleBrief).toHaveBeenLastCalledWith(expect.objectContaining({
      assignmentUid: 'u1', roleId: 'press-officer',
    }));

    // Later session and presence updates leave the live listener alone.
    latest('sessions/s1')?.next(pressSessionSnapshot('active', 103));
    player({ assignedRoleId: null, activeConsoleRoleId: 'press-officer', lastSeenAt: 'latest' });
    expect(all(briefPath).length).toBe(listensBeforeStart + 1);
    expect(onError).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    restoreDoc();
  }
});

it('opens no brief listen at the game start for a player who does not hold the Press, or whose listen is live', () => {
  const { all, latest, player, brief, restoreDoc } = captureBriefListeners();
  const briefPath = 'sessions/s1/roleBriefs/u1';
  const onError = vi.fn();
  let stop: () => void = () => undefined;
  try {
    // An uncast player's refused listen is not reopened by the start.
    stop = subscribeBriefOnly(vi.fn(), onError);
    latest('sessions/s1')?.next(pressSessionSnapshot('lobby', 100));
    player({ assignedRoleId: null, activeConsoleRoleId: null });
    latest(briefPath)?.fail({ code: 'permission-denied' });
    const uncastListens = all(briefPath).length;
    latest('sessions/s1')?.next(pressSessionSnapshot('active', 101));
    expect(all(briefPath).length).toBe(uncastListens);
    stop();

    // A core player whose brief listener is live keeps it through the start.
    stop = subscribeBriefOnly(vi.fn(), onError);
    latest('sessions/s1')?.next(pressSessionSnapshot('lobby', 200));
    player({ assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist' });
    latest(briefPath)?.next(brief('shepherd-scientist', 'Scientist'));
    const coreListens = all(briefPath).length;
    latest('sessions/s1')?.next(pressSessionSnapshot('active', 201));
    expect(all(briefPath).length).toBe(coreListens);
  } finally {
    stop();
    restoreDoc();
  }
});

it('opens no further listen when the Press holder\'s restarted listen after the start is refused', () => {
  const { all, latest, player, restoreDoc } = captureBriefListeners();
  const briefPath = 'sessions/s1/roleBriefs/u1';
  const onError = vi.fn();
  let stop: () => void = () => undefined;
  try {
    stop = subscribeBriefOnly(vi.fn(), onError);
    latest('sessions/s1')?.next(pressSessionSnapshot('lobby', 100));
    player({ assignedRoleId: null, activeConsoleRoleId: 'press-officer' });
    latest(briefPath)?.fail({ code: 'permission-denied' });
    latest('sessions/s1')?.next(pressSessionSnapshot('active', 101));
    const listens = all(briefPath).length;
    // Refused under the state that is still current: no loop, and no error.
    latest(briefPath)?.fail({ code: 'permission-denied' });
    latest('sessions/s1')?.next(pressSessionSnapshot('active', 102));
    player({ assignedRoleId: null, activeConsoleRoleId: 'press-officer', lastSeenAt: 'later' });

    expect(all(briefPath).length).toBe(listens);
    expect(onError).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    restoreDoc();
  }
});

// #671: a Press holder who was disconnected when the game started is not dealt
// the brief then; the server deals it when they next open the Press console. That
// deal changes nothing the listener watches, so the Press claim that dealt it
// reopens a refused own-brief listen, once per claim.
function refusedAfterTheStart(onRoleBrief: ReturnType<typeof vi.fn>, onError: ReturnType<typeof vi.fn>,
    listeners: ReturnType<typeof captureBriefListeners>, fields: Record<string, unknown>) {
  const { latest } = listeners;
  const stop = subscribeBriefOnly(onRoleBrief, onError);
  latest('sessions/s1')?.next(pressSessionSnapshot('lobby', 100));
  listeners.player(fields);
  latest('sessions/s1/roleBriefs/u1')?.fail({ code: 'permission-denied' });
  // The start deals nothing to a holder it did not see connected, so the restarted listen is refused too.
  latest('sessions/s1')?.next(pressSessionSnapshot('active', 101));
  latest('sessions/s1/roleBriefs/u1')?.fail({ code: 'permission-denied' });
  return stop;
}

it('delivers a Press holder\'s brief dealt when they open the Press console after missing the start, without a reload', async () => {
  const { reopenRoleBriefAfterPressClaim } = await import('./firestore');
  const listeners = captureBriefListeners();
  const { all, latest, brief, restoreDoc } = listeners;
  const briefPath = 'sessions/s1/roleBriefs/u1';
  const onRoleBrief = vi.fn();
  const onError = vi.fn();
  let stop: () => void = () => undefined;
  try {
    stop = refusedAfterTheStart(onRoleBrief, onError, listeners, { assignedRoleId: null, activeConsoleRoleId: 'press-officer' });
    const listens = all(briefPath).length;

    // Opening the Press console deals the brief; the accepted claim reopens the listen once.
    reopenRoleBriefAfterPressClaim();
    expect(all(briefPath).length).toBe(listens + 1);
    latest(briefPath)?.next(brief('press-officer', 'Press Officer'));
    expect(onRoleBrief).toHaveBeenLastCalledWith(expect.objectContaining({
      assignmentUid: 'u1', roleId: 'press-officer',
    }));

    // A later claim while the listen is live opens nothing.
    reopenRoleBriefAfterPressClaim();
    expect(all(briefPath).length).toBe(listens + 1);
    expect(onError).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    restoreDoc();
  }
});

it('opens no brief listen on a Press claim for a player with no brief assignment, and does not loop on a refusal', async () => {
  const { reopenRoleBriefAfterPressClaim } = await import('./firestore');
  const listeners = captureBriefListeners();
  const { all, latest, restoreDoc } = listeners;
  const briefPath = 'sessions/s1/roleBriefs/u1';
  const onError = vi.fn();
  let stop: () => void = () => undefined;
  try {
    // An uncast player off the Press console has no brief to wait for.
    stop = refusedAfterTheStart(vi.fn(), onError, listeners, { assignedRoleId: null, activeConsoleRoleId: null });
    const uncastListens = all(briefPath).length;
    reopenRoleBriefAfterPressClaim();
    expect(all(briefPath).length).toBe(uncastListens);
    stop();

    // A Press claim in the lobby deals nothing, so it reopens nothing.
    stop = subscribeBriefOnly(vi.fn(), onError);
    latest('sessions/s1')?.next(pressSessionSnapshot('lobby', 100));
    listeners.player({ assignedRoleId: null, activeConsoleRoleId: 'press-officer' });
    latest(briefPath)?.fail({ code: 'permission-denied' });
    const lobbyListens = all(briefPath).length;
    reopenRoleBriefAfterPressClaim();
    expect(all(briefPath).length).toBe(lobbyListens);
    stop();

    // A holder whose reopened listen is refused again (nothing was dealt) waits for the next claim.
    stop = refusedAfterTheStart(vi.fn(), onError, listeners, { assignedRoleId: null, activeConsoleRoleId: 'press-officer' });
    const listens = all(briefPath).length;
    reopenRoleBriefAfterPressClaim();
    latest(briefPath)?.fail({ code: 'permission-denied' });
    latest('sessions/s1')?.next(pressSessionSnapshot('active', 102));
    listeners.player({ assignedRoleId: null, activeConsoleRoleId: 'press-officer', lastSeenAt: 'later' });
    expect(all(briefPath).length).toBe(listens + 1);

    // #671 review S1: once the subscription is torn down (leaving the session, a session
    // switch), a claim reply that lands late opens no brief listen that nothing would close.
    stop();
    stop = () => undefined;
    reopenRoleBriefAfterPressClaim();
    expect(all(briefPath).length).toBe(listens + 1);
  } finally {
    stop();
    restoreDoc();
  }
});

// #671 review S1: a real Press holder is a member, so the session (and the
// start of play) reaches them only through the current-member read feed.
function pressMemberFeed() {
  const listeners = captureBriefListeners();
  let phase = 'lobby';
  const call = vi.fn().mockImplementation(async () => ({ data: {
    type: 'current-member-session', sessionId: 's1', actorUid: 'u1', groupId: 'fleet-1',
    connectionGeneration: 1, assignedRoleId: null, activeConsoleRoleId: 'press-officer',
    session: { ...sessionData(8), phase, currentTurn: phase === 'lobby' ? 0 : 1,
      memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: [] },
      shuttleDockings: [], shuttleVisitLog: [] },
  } }));
  vi.mocked(httpsCallable).mockReturnValue(call as never);
  const onSession = vi.fn();
  const onRoleBrief = vi.fn();
  const onError = vi.fn();
  const stop = subscribeSessionState('s1', 'u1', {
    sessionReadAudience: 'member', onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
    onRoleBrief, onError,
  });
  // Each server player snapshot drives one member read; wait for its reply.
  const memberRead = async (lastSeenAt: string) => {
    const delivered = onSession.mock.calls.length;
    listeners.player({ fleetGroupId: 'fleet-1', connectionGeneration: 1, assignedRoleId: null,
      activeConsoleRoleId: 'press-officer', lastSeenAt });
    await vi.waitFor(() => expect(onSession.mock.calls.length).toBeGreaterThan(delivered));
    expect(onSession).toHaveBeenLastCalledWith(expect.objectContaining({ phase }));
  };
  const restore = () => {
    stop();
    vi.mocked(httpsCallable).mockReset();
    listeners.restoreDoc();
  };
  return { ...listeners, call, onRoleBrief, onError, memberRead, restore,
    startGame: () => { phase = 'active'; } };
}

it('delivers a member Press holder\'s brief when the member feed shows the game started, with one restarted listen', async () => {
  const feed = pressMemberFeed();
  const briefPath = 'sessions/s1/roleBriefs/u1';
  try {
    await feed.memberRead('t0');
    // Nothing is dealt in the lobby, so the rules refuse the own-brief listen.
    feed.latest(briefPath)?.fail({ code: 'permission-denied' });
    expect(feed.onRoleBrief).toHaveBeenLastCalledWith(null);
    await feed.memberRead('t1');
    const listensBeforeStart = feed.all(briefPath).length;

    // startGame deals the brief; the next member read carries the active phase.
    feed.startGame();
    await feed.memberRead('t2');
    expect(feed.all(briefPath).length).toBe(listensBeforeStart + 1);
    feed.latest(briefPath)?.next(feed.brief('press-officer', 'Press Officer'));
    expect(feed.onRoleBrief).toHaveBeenLastCalledWith(expect.objectContaining({
      assignmentUid: 'u1', roleId: 'press-officer',
    }));

    // Later member reads leave the live listener alone.
    await feed.memberRead('t3');
    await feed.memberRead('t4');
    expect(feed.all(briefPath).length).toBe(listensBeforeStart + 1);
    expect(feed.onError).toHaveBeenCalledTimes(1);
  } finally {
    feed.restore();
  }
});

it('opens no further listen when a member Press holder\'s restarted listen after the start is refused', async () => {
  const feed = pressMemberFeed();
  const briefPath = 'sessions/s1/roleBriefs/u1';
  try {
    await feed.memberRead('t0');
    feed.latest(briefPath)?.fail({ code: 'permission-denied' });
    const listensBeforeStart = feed.all(briefPath).length;
    feed.startGame();
    await feed.memberRead('t1');
    expect(feed.all(briefPath).length).toBe(listensBeforeStart + 1);

    // Refused under the state that is still current: no loop, and no error.
    feed.latest(briefPath)?.fail({ code: 'permission-denied' });
    for (const lastSeenAt of ['t2', 't3', 't4', 't5']) await feed.memberRead(lastSeenAt);
    expect(feed.all(briefPath).length).toBe(listensBeforeStart + 1);
    expect(feed.onError).toHaveBeenCalledTimes(1);
  } finally {
    feed.restore();
  }
});

it('hydrates a reciprocal Friend role without exposing the partner UID to unrelated projections', () => {
  const { callbacks } = captureSessionListener();
  const onPrivateLoyalty = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
    onPrivateLoyalty, onError: vi.fn(),
  });

  callbacks[3]?.({
    exists: () => true,
    get: () => ({
      type: 'loyalty', kind: 'friend', suspicion: 0,
      partnerUid: 'u2', partnerRoleId: 'admiral',
    }),
  });

  expect(onPrivateLoyalty).toHaveBeenCalledWith({
    kind: 'friend', suspicion: 0, partnerUid: 'u2', partnerRoleId: 'admiral',
  });
});

it('keeps legacy Friend cards incomplete without exposing a UID and rejects malformed tuples', () => {
  const { callbacks } = captureSessionListener();
  const onPrivateLoyalty = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
    onPrivateLoyalty, onError: vi.fn(),
  });

  callbacks[3]?.({
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: 'u2' }),
  });
  expect(onPrivateLoyalty).toHaveBeenLastCalledWith({
    kind: 'friend', suspicion: 0, partnerUid: 'u2',
  });

  for (const payload of [
    { kind: 'friend', suspicion: 0, partnerUid: 'u2', partnerRoleId: 'admiral' },
    { type: 'loyalty', kind: 'friend', suspicion: 1, partnerUid: 'u2', partnerRoleId: 'admiral' },
    { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: 'u1', partnerRoleId: 'admiral' },
    { type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: 'u2', partnerRoleId: 'unknown-role' },
  ]) {
    callbacks[3]?.({ exists: () => true, get: () => payload });
    expect(onPrivateLoyalty).toHaveBeenLastCalledWith(null);
  }
});

it.each(['permission-denied', 'not-found'])('clears a private Friend card on terminal secret access loss (%s)', (code) => {
  const { callbacks, errors } = captureSessionListener();
  const onPrivateLoyalty = vi.fn();
  const onError = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onSeats: vi.fn(), onKicked: vi.fn(),
    onPrivateLoyalty, onError,
  });

  callbacks[3]?.({
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'friend', suspicion: 0, partnerUid: 'u2', partnerRoleId: 'admiral' }),
  });
  errors[3]?.({ code });

  expect(onPrivateLoyalty).toHaveBeenLastCalledWith(null);
  expect(onError).not.toHaveBeenCalled();
});

it('hydrates the known facilitator census only from server authority and allowlists its fields', () => {
  const { callbacks } = captureSessionListener();
  const onLoyaltyCensus = vi.fn();
  subscribeLoyaltyCensus('s1', onLoyaltyCensus);

  callbacks[0]?.({
    metadata: { fromCache: true },
    exists: () => true,
    data: () => ({
      type: 'loyalty-census', revision: 7,
      entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 10, notes: 'secret' }],
    }),
  });
  expect(onLoyaltyCensus).not.toHaveBeenCalled();

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'loyalty-census', revision: 7,
      entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 10, notes: 'secret' }],
    }),
  });
  expect(onLoyaltyCensus).toHaveBeenCalledWith({
    revision: 7,
    entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 10 }],
  });

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ type: 'loyalty-census', revision: 8, entries: [{ uid: 'players/u2', kind: 'wolf-agent', suspicion: 10 }] }),
  });
  expect(onLoyaltyCensus).toHaveBeenLastCalledWith(null);
});

it('subscribes to the server-only arrest calculation, rejects cached or malformed state, and stays monotonic', () => {
  const { callbacks, unsubscribeSpies } = captureSessionListener();
  const onCalculation = vi.fn();
  const unsubscribe = subscribeGmArrestPosseCalculation('s1', onCalculation);
  const result = {
    type: 'arrest-posse-calculation', sessionId: 's1', revision: 3,
    requestId: 'arrest-3', targetUid: 'u2', defenders: 2, adjustment: 1,
    requiredPlayers: 8, censusRevision: 9,
  };

  callbacks[0]?.({ metadata: { fromCache: true }, exists: () => true, data: () => result });
  expect(onCalculation).not.toHaveBeenCalled();
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => result });
  callbacks[0]?.({
    metadata: { fromCache: false }, exists: () => true,
    data: () => ({ ...result, revision: 2, requestId: 'arrest-2' }),
  });
  expect(onCalculation).toHaveBeenCalledTimes(1);
  expect(onCalculation).toHaveBeenLastCalledWith(result);

  callbacks[0]?.({
    metadata: { fromCache: false }, exists: () => true,
    data: () => ({ ...result, revision: 4, requestId: 'arrest-4', suspicion: 14 }),
  });
  expect(onCalculation.mock.calls).toEqual([[result], [null]]);
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => result });
  expect(onCalculation.mock.calls).toEqual([[result], [null]]);
  const recovered = { ...result, revision: 5, requestId: 'arrest-5' };
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => recovered });
  expect(onCalculation).toHaveBeenLastCalledWith(recovered);
  unsubscribe();
  const callsAtUnsubscribe = onCalculation.mock.calls.length;
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => result });
  expect(unsubscribeSpies[0]).toHaveBeenCalledOnce();
  expect(onCalculation).toHaveBeenCalledTimes(callsAtUnsubscribe);
});

it('projects only complete server-confirmed PC04 mission-start receipts to the facilitator', () => {
  const { callbacks, unsubscribeSpies } = captureSessionListener();
  const onReceipts = vi.fn();
  const stop = subscribeGmMissionStartSnapshots('s1', onReceipts);
  const receipt = {
    type: 'away-mission-start-snapshot', sessionId: 's1',
    opportunityId: 'arrival-fleet-1-A-5143', missionId: 'mission-arrival-fleet-1-A-5143',
    groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L',
    sourceShipId: 'aegis', sourceTransitionId: 'jump-entry-1', sourceCycle: 2,
    missionLeader: { uid: 'alice', roleId: 'wing-commander' },
    actorUid: 'gm1', instanceId: 'bridge', requestId: 'start-1',
    source: {
      assumptionId: 'PC04-A1', playerGuide: 'Player’s Guide v1.1 pp. 14–15',
      facilitatorGuide: 'Facilitator’s Guide v1.1 pp. 13–17',
      a4CardPack: 'A4 card pack v1.1, printed shuttle and ship sheets',
      ruleId: 'new-location-mission-with-team-selected-leader',
    },
    inputs: {
      expectedSetupRevision: 4, expectedPhaseRevision: 3, expectedCycle: 2,
      availableCarrierCraftIds: ['starlight'],
      participantSnapshots: [{ uid: 'alice', roleId: 'wing-commander' }],
      missionLeaderUid: 'alice',
    },
    modifiers: [], outcome: 'started',
    stateDelta: { missionSnapshotCreated: true, participantHandCount: 1, participantPointerCount: 1 },
    revisions: { setup: 4, phase: { cycle: 2, phase: 'coordination', revision: 3 } },
    replay: { status: 'committed', requestId: 'start-1' },
    recovery: { duplicateStart: 'This source opportunity can start only once.' },
    createdAt: '2026-01-01T00:00:00.000Z',
    cardId: 'A♥',
  };
  const publish = (data: Record<string, unknown>, fromCache: boolean) => callbacks[0]?.({
    metadata: { fromCache },
    docs: [{ id: receipt.opportunityId, data: () => data }],
  });

  publish(receipt, true);
  expect(onReceipts).toHaveBeenCalledWith([]);
  publish(receipt, false);
  expect(onReceipts).toHaveBeenLastCalledWith([expect.objectContaining({
    opportunityId: receipt.opportunityId, missionId: receipt.missionId,
    source: { assumptionId: 'PC04-A1', a4CardPack: receipt.source.a4CardPack,
      playerGuide: receipt.source.playerGuide, facilitatorGuide: receipt.source.facilitatorGuide,
      ruleId: receipt.source.ruleId },
    inputs: expect.objectContaining({ missionLeaderUid: 'alice' }),
  })]);
  expect(onReceipts.mock.calls.at(-1)?.[0]?.[0]).not.toHaveProperty('cardId');
  expect(onReceipts.mock.calls.at(-1)?.[0]?.[0]?.inputs).toMatchObject({
    availableCarrierCraftIds: ['starlight'],
    participantSnapshots: [{ uid: 'alice', roleId: 'wing-commander' }],
  });
  expect(onReceipts.mock.calls.at(-1)?.[0]?.[0]?.inputs.participantSnapshots[0])
    .not.toHaveProperty('craftIds');
  publish({ ...receipt, source: { ...receipt.source, assumptionId: 'unknown' } }, false);
  expect(onReceipts).toHaveBeenLastCalledWith([]);

  stop();
  expect(unsubscribeSpies[0]).toHaveBeenCalledOnce();
});

it('hydrates only canonical facilitator Wolf clue disclosures', () => {
  const { callbacks } = captureSessionListener();
  const onDisclosure = vi.fn();
  subscribeGmWolfClueDisclosure('s1', onDisclosure);

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-clue-disclosure', revision: 5, actorUid: 'u2',
      action: 'sabotage-supplies', cycle: 3, requestId: 'wolf-supply-1',
      oldSuspicion: 8, increment: 2, newSuspicion: 10,
      roll: 6, total: 16, clueTier: 'wolf-activity-hint',
      facilitatorInstruction: 'Tell someone a Wolf was behind this, and add a hint about who.',
      hiddenExtra: 'discard me',
    }),
  });
  expect(onDisclosure).toHaveBeenCalledWith({
    revision: 5, actorUid: 'u2', action: 'sabotage-supplies', cycle: 3,
    requestId: 'wolf-supply-1', oldSuspicion: 8, increment: 2,
    newSuspicion: 10, roll: 6, total: 16,
    clueTier: 'wolf-activity-hint',
    facilitatorInstruction: 'Tell someone a Wolf was behind this, and add a hint about who.',
  });

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-clue-disclosure', revision: 6, actorUid: 'u2',
      action: 'sabotage-supplies', cycle: 3, requestId: 'wolf-supply-2',
      oldSuspicion: 10, increment: 2, newSuspicion: 12,
      roll: 7, total: 19, clueTier: 'wolf-activity-hint',
      facilitatorInstruction: 'Tell someone a Wolf was behind this, and add a hint about who.',
    }),
  });
  expect(onDisclosure).toHaveBeenLastCalledWith(null);
});

it('hydrates only canonical complete facilitator Wolf action receipts', () => {
  const { callbacks } = captureSessionListener();
  const onReceipt = vi.fn();
  subscribeGmWolfActionReceipt('s1', onReceipt);

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-action-receipt', status: 'committed', action: 'sabotage-supplies',
      projectionRevision: 5, sessionId: 's1', requestId: 'wolf-supply-1', cycle: 3, revision: 1,
      actorUid: 'u2', actorRoleId: 'dione-engineer', vesselId: 'philia',
      phase: 'active', idempotencyKey: 'wolf-supply-1',
      auditId: 'wolf-supply-sabotage-wolf-supply-1',
      resourceId: 'food', destroyedAmount: 2, remainingAmount: 3,
      oldSuspicion: 8, suspicionIncrement: 2, newSuspicion: 10,
      roll: 6, total: 16, clueTier: 'wolf-activity-hint',
      facilitatorInstruction: 'Tell someone a Wolf was behind this, and add a hint about who.',
      hiddenExtra: 'discard me',
    }),
  });
  expect(onReceipt).toHaveBeenLastCalledWith(expect.objectContaining({
    type: 'wolf-action-receipt', actorUid: 'u2', vesselId: 'philia',
    destroyedAmount: 2, newSuspicion: 10, roll: 6, total: 16,
  }));
  expect(onReceipt.mock.calls.at(-1)?.[0]).not.toHaveProperty('hiddenExtra');

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-action-receipt', status: 'committed', action: 'sabotage-console',
      projectionRevision: 6, sessionId: 's1', requestId: 'wolf-console-1', cycle: 3, revision: 2,
      actorUid: 'u2', actorRoleId: 'dione-engineer', phase: 'active',
      idempotencyKey: 'wolf-console-1', auditId: 'wolf-console-sabotage-wolf-console-1',
      visitId: 'visit-1', targetShipId: 'aegis', targetSystemId: 'command-and-control',
      targetSystemName: 'Command and Control', mode: 'chosen',
      oldSuspicion: 10, suspicionIncrement: 4, newSuspicion: 14,
      roll: 1, total: 15, clueTier: 'wolf-activity',
      facilitatorInstruction: 'Tell someone a Wolf was behind this.',
    }),
  });
  expect(onReceipt).toHaveBeenLastCalledWith(expect.objectContaining({
    action: 'sabotage-console', visitId: 'visit-1', targetShipId: 'aegis',
    targetSystemId: 'command-and-control', targetSystemName: 'Command and Control',
    mode: 'chosen', suspicionIncrement: 4,
  }));

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-action-receipt', status: 'committed', action: 'sabotage-console',
      projectionRevision: 6, sessionId: 's1', requestId: 'wolf-console-armour', cycle: 3, revision: 2,
      actorUid: 'u2', actorRoleId: 'dione-engineer', phase: 'active',
      idempotencyKey: 'wolf-console-armour', auditId: 'wolf-console-sabotage-wolf-console-armour',
      visitId: 'visit-armour', targetShipId: 'aegis', targetSystemId: 'armoured-hull-i',
      targetSystemName: 'Armoured Hull I', mode: 'random',
      oldSuspicion: 10, suspicionIncrement: 2, newSuspicion: 12,
      roll: 1, total: 13, clueTier: 'wolf-activity',
      facilitatorInstruction: 'Tell someone a Wolf was behind this.',
    }),
  });
  expect(onReceipt).toHaveBeenLastCalledWith(null);

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-action-receipt', status: 'committed', action: 'provide-intel',
      projectionRevision: 6, sessionId: 's1', requestId: 'wolf-intel-1', cycle: 4, revision: 2,
      actorUid: 'u2', actorRoleId: 'dione-engineer', phase: 'active',
      idempotencyKey: 'wolf-intel-1', auditId: 'wolf-intelligence-wolf-intel-1',
      message: 'Relay quiet.', oldSuspicion: 8, suspicionIncrement: 3, newSuspicion: 11,
      roll: 1, total: 12, clueTier: 'wolf-activity',
      facilitatorInstruction: 'Tell someone a Wolf was behind this.',
    }),
  });
  expect(onReceipt).toHaveBeenLastCalledWith(expect.objectContaining({
    action: 'provide-intel', message: 'Relay quiet.', suspicionIncrement: 3,
    newSuspicion: 11, auditId: 'wolf-intelligence-wolf-intel-1',
  }));
  expect(onReceipt.mock.calls.at(-1)?.[0]).not.toHaveProperty('resourceId');

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-action-receipt', status: 'committed', action: 'homing-beacon',
      projectionRevision: 6, sessionId: 's1', requestId: 'wolf-beacon-1', cycle: 4, revision: 3,
      actorUid: 'u2', actorRoleId: 'dione-engineer', phase: 'active',
      idempotencyKey: 'wolf-beacon-1', auditId: 'wolf-homing-beacon-wolf-beacon-1',
      groupId: 'fleet-1', coordinate: '5143', dueCycle: 5,
      arrivalTiming: 'after-cycle-start', oldSuspicion: 11, suspicionIncrement: 5,
      newSuspicion: 16, roll: 1, total: 17, clueTier: 'wolf-activity-hint',
      facilitatorInstruction: 'Tell someone a Wolf was behind this, and add a hint about who.',
    }),
  });
  expect(onReceipt).toHaveBeenLastCalledWith(expect.objectContaining({
    action: 'homing-beacon', groupId: 'fleet-1', coordinate: '5143',
    dueCycle: 5, arrivalTiming: 'after-cycle-start', suspicionIncrement: 5,
  }));
  expect(onReceipt.mock.calls.at(-1)?.[0]).not.toHaveProperty('message');

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-action-receipt', status: 'committed', action: 'homing-beacon',
      projectionRevision: 6, sessionId: 's1', requestId: 'wolf-beacon-unprinted', cycle: 4, revision: 4,
      actorUid: 'u2', actorRoleId: 'dione-engineer', phase: 'active',
      idempotencyKey: 'wolf-beacon-unprinted',
      auditId: 'wolf-homing-beacon-wolf-beacon-unprinted',
      groupId: 'fleet-1', coordinate: '1111', dueCycle: 5,
      arrivalTiming: 'after-cycle-start', oldSuspicion: 16, suspicionIncrement: 5,
      newSuspicion: 21, roll: 1, total: 22, clueTier: 'strong-hint',
      facilitatorInstruction: 'Give someone a strong hint.',
    }),
  });
  expect(onReceipt).toHaveBeenLastCalledWith(null);

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-action-receipt', status: 'committed', action: 'homing-beacon',
      projectionRevision: 6, sessionId: 's1', requestId: 'wolf-beacon-early', cycle: 4, revision: 4,
      actorUid: 'u2', actorRoleId: 'dione-engineer', phase: 'active',
      idempotencyKey: 'wolf-beacon-early', auditId: 'wolf-homing-beacon-wolf-beacon-early',
      groupId: 'fleet-1', coordinate: '5143', dueCycle: 5,
      arrivalTiming: 'at-cycle-start', oldSuspicion: 16, suspicionIncrement: 5,
      newSuspicion: 21, roll: 1, total: 22, clueTier: 'strong-hint',
      facilitatorInstruction: 'Give someone a strong hint.',
    }),
  });
  expect(onReceipt).toHaveBeenLastCalledWith(null);

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-action-receipt', status: 'committed', action: 'sabotage-supplies',
      projectionRevision: 6, sessionId: 's1', requestId: 'wolf-supply-tampered', cycle: 4, revision: 1,
      actorUid: 'u3', actorRoleId: 'admiral', vesselId: 'philia',
      phase: 'active', idempotencyKey: 'wolf-supply-tampered',
      auditId: 'wolf-supply-sabotage-wolf-supply-tampered',
      resourceId: 'food', destroyedAmount: 1, remainingAmount: 2,
      oldSuspicion: 0, suspicionIncrement: 2, newSuspicion: 2,
      roll: 1, total: 3, clueTier: 'none', facilitatorInstruction: 'Nothing.',
    }),
  });
  expect(onReceipt).toHaveBeenLastCalledWith(null);

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-action-receipt', status: 'committed', action: 'sabotage-supplies',
      projectionRevision: 6, sessionId: 's1', requestId: 'wolf-supply-2', cycle: 4, revision: 1,
      actorUid: 'u3', actorRoleId: 'dione-engineer', vesselId: 'philia',
      phase: 'active', idempotencyKey: 'wolf-supply-2',
      auditId: 'wolf-supply-sabotage-wolf-supply-2',
      resourceId: 'food', destroyedAmount: 1, remainingAmount: 2,
      oldSuspicion: 0, suspicionIncrement: 2, newSuspicion: 2,
      roll: 1, total: 3, clueTier: 'none', facilitatorInstruction: 'Nothing.',
    }),
  });
  expect(onReceipt).toHaveBeenLastCalledWith(expect.objectContaining({
    projectionRevision: 6, revision: 1, actorUid: 'u3',
  }));

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-action-receipt', status: 'committed', action: 'sabotage-supplies',
      projectionRevision: 7, sessionId: 's1', requestId: 'wolf-supply-3', cycle: 4, revision: 2,
      actorUid: 'u3', actorRoleId: 'dione-engineer', vesselId: 'philia',
      phase: 'active', idempotencyKey: 'wolf-supply-3',
      auditId: 'wolf-supply-sabotage-wolf-supply-3',
      resourceId: 'food', destroyedAmount: 1, remainingAmount: 1,
      oldSuspicion: 2, suspicionIncrement: 2, newSuspicion: 4,
      roll: 7, total: 11, clueTier: 'natural-change',
      facilitatorInstruction: 'Let someone notice the change, made to look accidental or natural.',
    }),
  });
  expect(onReceipt).toHaveBeenLastCalledWith(null);
});

it('hydrates only canonical durable Wolf suspicion history from server snapshots', () => {
  const { callbacks, unsubscribeSpies } = captureSessionListener();
  const onHistory = vi.fn();
  const stop = subscribeGmWolfSuspicionHistory('s1', onHistory);
  const valid = {
    type: 'wolf-suspicion-history', status: 'committed',
    action: 'sabotage-supplies', source: 'wolf-supply-sabotage',
    sessionId: 's1', requestId: 'wolf-supply-1', cycle: 3,
    actorUid: 'u2', actorRoleId: 'dione-engineer',
    oldSuspicion: 8, increment: 2, newSuspicion: 10,
    roll: 6, total: 16, clueTier: 'wolf-activity-hint',
    disclosure: 'Tell someone a Wolf was behind this, and add a hint about who.',
    auditId: 'wolf-supply-sabotage-wolf-supply-1',
    createdAt: '2026-09-20T20:00:00.000Z', hiddenExtra: 'discard me',
  };
  const longRequestId = `wolf-supply-${'x'.repeat(100)}`;
  const intelligence = {
    ...valid,
    action: 'provide-intel', source: 'wolf-intelligence', requestId: 'wolf-intel-1',
    oldSuspicion: 8, increment: 3, newSuspicion: 11, roll: 1, total: 12,
    clueTier: 'wolf-activity', disclosure: 'Tell someone a Wolf was behind this.',
    auditId: 'wolf-intelligence-wolf-intel-1',
  };
  const beacon = {
    ...valid,
    action: 'homing-beacon', source: 'wolf-homing-beacon', requestId: 'wolf-beacon-1',
    oldSuspicion: 11, increment: 5, newSuspicion: 16, roll: 1, total: 17,
    clueTier: 'wolf-activity-hint',
    disclosure: 'Tell someone a Wolf was behind this, and add a hint about who.',
    auditId: 'wolf-homing-beacon-wolf-beacon-1',
  };
  const consoleSabotage = {
    ...valid,
    action: 'sabotage-console', source: 'wolf-console-sabotage', requestId: 'wolf-console-1',
    visitId: 'visit-1', targetShipId: 'dione', targetSystemId: 'reactor',
    targetSystemName: 'Reactor', mode: 'random', oldSuspicion: 1, increment: 2,
    newSuspicion: 3, roll: 1, total: 4, clueTier: 'none', disclosure: 'Nothing.',
    auditId: 'wolf-console-sabotage-wolf-console-1',
  };
  callbacks[0]?.({
    metadata: { fromCache: true },
    docs: [{ data: () => valid }],
  });
  expect(onHistory).not.toHaveBeenCalled();
  callbacks[0]?.({
    metadata: { fromCache: false },
    docs: [{ data: () => consoleSabotage }],
  });
  expect(onHistory).toHaveBeenLastCalledWith([expect.objectContaining({
    action: 'sabotage-console', source: 'wolf-console-sabotage',
    targetShipId: 'dione', targetSystemId: 'reactor', mode: 'random', increment: 2,
  })]);
  callbacks[0]?.({
    metadata: { fromCache: false },
    docs: [
      { data: () => valid },
      { data: () => ({ ...valid, requestId: 'tampered', total: 17 }) },
      { data: () => ({
        ...valid,
        requestId: longRequestId,
        auditId: `wolf-supply-sabotage-${longRequestId}`,
      }) },
      { data: () => intelligence },
      { data: () => beacon },
    ],
  });
  expect(onHistory).toHaveBeenLastCalledWith([
    expect.objectContaining({ requestId: 'wolf-supply-1', oldSuspicion: 8, newSuspicion: 10 }),
    expect.objectContaining({ requestId: longRequestId }),
    expect.objectContaining({
      requestId: 'wolf-intel-1', source: 'wolf-intelligence', increment: 3, newSuspicion: 11,
    }),
    expect.objectContaining({
      requestId: 'wolf-beacon-1', source: 'wolf-homing-beacon', increment: 5,
      newSuspicion: 16,
    }),
  ]);
  expect(onHistory.mock.calls.at(-1)?.[0]?.[0]).not.toHaveProperty('hiddenExtra');
  stop();
  expect(unsubscribeSpies[0]).toHaveBeenCalledOnce();
  expect(onHistory).toHaveBeenLastCalledWith([]);
});

it('projects facilitator-only P.D.F. news relay records newest first and drops malformed ones', () => {
  const { callbacks, unsubscribeSpies } = captureSessionListener();
  const onAudits = vi.fn();
  const stop = subscribeGmPdfNewsRelayAudits('s1', onAudits);
  const relay = {
    type: 'pdf-news-relay-audit', sessionId: 's1', requestId: 'relay-1', actorUid: 'colonel',
    actorRoleId: 'refinery-124-pdf-colonel', groupId: 'fleet-1', cycle: 3,
    text: 'Raiders sighted near the refinery.', handedToPress: true, createdAt: '2026-11-05T20:00:00.000Z',
  };
  callbacks[0]?.({ metadata: { fromCache: true }, docs: [{ id: 'relay-1', data: () => relay }] });
  expect(onAudits).not.toHaveBeenCalled();
  callbacks[0]?.({ metadata: { fromCache: false }, docs: [
    { id: 'relay-1', data: () => relay },
    { id: 'relay-2', data: () => ({ ...relay, requestId: 'relay-2', handedToPress: false,
      createdAt: '2026-11-05T20:05:00.000Z' }) },
    { id: 'relay-3', data: () => ({ ...relay, requestId: 'relay-3', groupId: 'not-a-group' }) },
  ] });
  expect(onAudits).toHaveBeenLastCalledWith([
    { requestId: 'relay-2', actorRoleId: 'refinery-124-pdf-colonel', groupId: 'fleet-1', cycle: 3,
      text: 'Raiders sighted near the refinery.', handedToPress: false, createdAt: '2026-11-05T20:05:00.000Z' },
    { requestId: 'relay-1', actorRoleId: 'refinery-124-pdf-colonel', groupId: 'fleet-1', cycle: 3,
      text: 'Raiders sighted near the refinery.', handedToPress: true, createdAt: '2026-11-05T20:00:00.000Z' },
  ]);
  expect(onAudits.mock.calls.at(-1)?.[0]?.[0]).not.toHaveProperty('actorUid');
  stop();
  expect(unsubscribeSpies[0]).toHaveBeenCalledOnce();
});

it('strictly projects pending GM sabotage alerts and clears malformed or stale callbacks', () => {
  const { callbacks, unsubscribeSpies } = captureSessionListener();
  const onAlerts = vi.fn();
  const stop = subscribeGmWolfHackingAlerts('s1', onAlerts);
  const alert = {
    type: 'wolf-hacking-alert', state: 'pending', alertId: 'console-1',
    sessionId: 's1', requestId: 'console-1', action: 'sabotage-console',
    source: 'wolf-console-sabotage', cycle: 3, actorUid: 'u2',
    actorRoleId: 'dione-engineer', auditId: 'wolf-console-sabotage-console-1',
    revision: 1, visitId: 'visit-1', targetShipId: 'dione', targetSystemId: 'reactor',
    targetSystemName: 'Reactor', mode: 'chosen', clueTier: 'none',
    clueInstruction: 'Nothing.', createdAt: '2026-09-20T20:00:00.000Z',
  };
  const supplyAlert = {
    ...alert, alertId: 'supplies-1', requestId: 'supplies-1',
    action: 'sabotage-supplies', source: 'wolf-supply-sabotage',
    auditId: 'wolf-supply-sabotage-supplies-1', shuttleId: 'philia',
    resourceId: 'food', destroyedAmount: 2, remainingAmount: 3,
  };
  const acknowledgedAlert = {
    ...alert, alertId: 'acknowledged-1', requestId: 'acknowledged-1',
    auditId: 'wolf-console-sabotage-acknowledged-1', state: 'acknowledged', revision: 2,
    acknowledgedBy: 'gm-uid', acknowledgedByInstanceId: 'gm-1',
    acknowledgedAt: '2026-09-20T20:01:00.000Z', clueInstructionHandled: true,
    clueInstructionHandledBy: 'gm-uid', clueInstructionHandledAt: '2026-09-20T20:01:00.000Z',
    overlayNoticeId: 'notice-000000000001', overlayNoticeSequence: 1,
  };
  for (const key of ['visitId', 'targetShipId', 'targetSystemId', 'targetSystemName', 'mode'] as const) {
    delete (supplyAlert as Record<string, unknown>)[key];
  }
  callbacks[0]?.({ metadata: { fromCache: true }, docs: [
    { id: 'console-1', data: () => alert }, { id: 'supplies-1', data: () => supplyAlert },
  ] });
  expect(onAlerts).not.toHaveBeenCalled();
  callbacks[0]?.({ metadata: { fromCache: false }, docs: [
    { id: 'console-1', data: () => alert }, { id: 'supplies-1', data: () => supplyAlert },
    { id: 'acknowledged-1', data: () => acknowledgedAlert },
  ] });
  expect(onAlerts).toHaveBeenLastCalledWith([
    expect.objectContaining({
      type: 'wolf-hacking-alert', alertId: 'console-1', actorUid: 'u2',
      targetShipId: 'dione', targetSystemId: 'reactor', clueInstruction: 'Nothing.',
    }),
    expect.objectContaining({
      type: 'wolf-hacking-alert', alertId: 'supplies-1',
      shuttleId: 'philia', resourceId: 'food', destroyedAmount: 2,
    }),
  ]);
  callbacks[0]?.({ metadata: { fromCache: false }, docs: [
    { id: 'console-1', data: () => ({ ...alert, privateExtra: 'reject' }) },
  ] });
  expect(onAlerts).toHaveBeenLastCalledWith(null);
  callbacks[0]?.({ metadata: { fromCache: false }, docs: [
    { id: 'acknowledged-1', data: () => ({ ...acknowledgedAlert, revision: 1 }) },
  ] });
  expect(onAlerts).toHaveBeenLastCalledWith(null);
  stop();
  expect(unsubscribeSpies[0]).toHaveBeenCalledOnce();
  callbacks[0]?.({ metadata: { fromCache: false }, docs: [{ id: 'console-1', data: () => alert }] });
  expect(onAlerts).toHaveBeenLastCalledWith(null);
});

it('shows a stored Wolf clue record in the current wording, whatever sentence an earlier release stored for its band (#681)', () => {
  // Records written by an earlier release carry that release's sentence for
  // the same clue band. This stand-in has the same shape: a short sentence
  // that is not the current wording. The band comes from the stored total.
  const earlierSentence = 'A sentence an earlier release stored for this clue band.';
  const currentHintWording = 'Tell someone a Wolf was behind this, and add a hint about who.';
  const { callbacks } = captureSessionListener();
  const onDisclosure = vi.fn();
  const onReceipt = vi.fn();
  const onHistory = vi.fn();
  const onAlerts = vi.fn();
  subscribeGmWolfClueDisclosure('s1', onDisclosure);
  subscribeGmWolfActionReceipt('s1', onReceipt);
  subscribeGmWolfSuspicionHistory('s1', onHistory);
  subscribeGmWolfHackingAlerts('s1', onAlerts);

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-clue-disclosure', revision: 5, actorUid: 'u2',
      action: 'sabotage-supplies', cycle: 3, requestId: 'wolf-supply-1',
      oldSuspicion: 8, increment: 2, newSuspicion: 10,
      roll: 6, total: 16, clueTier: 'wolf-activity-hint',
      facilitatorInstruction: earlierSentence,
    }),
  });
  callbacks[1]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-action-receipt', status: 'committed', action: 'sabotage-supplies',
      projectionRevision: 5, sessionId: 's1', requestId: 'wolf-supply-1', cycle: 3, revision: 1,
      actorUid: 'u2', actorRoleId: 'dione-engineer', vesselId: 'philia',
      phase: 'active', idempotencyKey: 'wolf-supply-1',
      auditId: 'wolf-supply-sabotage-wolf-supply-1',
      resourceId: 'food', destroyedAmount: 2, remainingAmount: 3,
      oldSuspicion: 8, suspicionIncrement: 2, newSuspicion: 10,
      roll: 6, total: 16, clueTier: 'wolf-activity-hint',
      facilitatorInstruction: earlierSentence,
    }),
  });
  callbacks[2]?.({
    metadata: { fromCache: false },
    docs: [{ data: () => ({
      type: 'wolf-suspicion-history', status: 'committed',
      action: 'sabotage-supplies', source: 'wolf-supply-sabotage',
      sessionId: 's1', requestId: 'wolf-supply-1', cycle: 3,
      actorUid: 'u2', actorRoleId: 'dione-engineer',
      oldSuspicion: 8, increment: 2, newSuspicion: 10,
      roll: 6, total: 16, clueTier: 'wolf-activity-hint',
      disclosure: earlierSentence,
      auditId: 'wolf-supply-sabotage-wolf-supply-1',
      createdAt: '2026-09-20T20:00:00.000Z',
    }) }],
  });
  callbacks[3]?.({
    metadata: { fromCache: false },
    docs: [{ id: 'console-1', data: () => ({
      type: 'wolf-hacking-alert', state: 'pending', alertId: 'console-1',
      sessionId: 's1', requestId: 'console-1', action: 'sabotage-console',
      source: 'wolf-console-sabotage', cycle: 3, actorUid: 'u2',
      actorRoleId: 'dione-engineer', auditId: 'wolf-console-sabotage-console-1',
      revision: 1, visitId: 'visit-1', targetShipId: 'dione', targetSystemId: 'reactor',
      targetSystemName: 'Reactor', mode: 'chosen', clueTier: 'wolf-activity-hint',
      clueInstruction: earlierSentence, createdAt: '2026-09-20T20:00:00.000Z',
    }) }],
  });

  expect(onDisclosure).toHaveBeenLastCalledWith(expect.objectContaining({
    clueTier: 'wolf-activity-hint', facilitatorInstruction: currentHintWording,
  }));
  expect(onReceipt).toHaveBeenLastCalledWith(expect.objectContaining({
    clueTier: 'wolf-activity-hint', facilitatorInstruction: currentHintWording,
  }));
  expect(onHistory).toHaveBeenLastCalledWith([expect.objectContaining({
    clueTier: 'wolf-activity-hint', disclosure: currentHintWording,
  })]);
  expect(onAlerts).toHaveBeenLastCalledWith([expect.objectContaining({
    clueTier: 'wolf-activity-hint', clueInstruction: currentHintWording,
  })]);
});

it('still refuses a stored Wolf clue record whose band does not match its total (#681)', () => {
  const { callbacks } = captureSessionListener();
  const onDisclosure = vi.fn();
  subscribeGmWolfClueDisclosure('s1', onDisclosure);
  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-clue-disclosure', revision: 5, actorUid: 'u2',
      action: 'sabotage-supplies', cycle: 3, requestId: 'wolf-supply-1',
      oldSuspicion: 8, increment: 2, newSuspicion: 10,
      roll: 6, total: 16, clueTier: 'strong-hint',
      facilitatorInstruction: 'Give someone a strong hint.',
    }),
  });
  expect(onDisclosure).toHaveBeenLastCalledWith(null);
});


it('refuses a stored Wolf action receipt or history entry whose band does not match its total, and an alert with an unknown band (#681 review)', () => {
  // The console now shows the instruction for the stored band, so the band
  // check is the only thing that keeps the shown instruction tied to the roll.
  const { callbacks } = captureSessionListener();
  const onReceipt = vi.fn();
  const onHistory = vi.fn();
  const onAlerts = vi.fn();
  subscribeGmWolfActionReceipt('s1', onReceipt);
  subscribeGmWolfSuspicionHistory('s1', onHistory);
  subscribeGmWolfHackingAlerts('s1', onAlerts);

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'wolf-action-receipt', status: 'committed', action: 'sabotage-supplies',
      projectionRevision: 5, sessionId: 's1', requestId: 'wolf-supply-1', cycle: 3, revision: 1,
      actorUid: 'u2', actorRoleId: 'dione-engineer', vesselId: 'philia',
      phase: 'active', idempotencyKey: 'wolf-supply-1',
      auditId: 'wolf-supply-sabotage-wolf-supply-1',
      resourceId: 'food', destroyedAmount: 2, remainingAmount: 3,
      oldSuspicion: 8, suspicionIncrement: 2, newSuspicion: 10,
      roll: 6, total: 16, clueTier: 'traitor-name',
      facilitatorInstruction: "Give someone the traitor's name.",
    }),
  });
  callbacks[1]?.({
    metadata: { fromCache: false },
    docs: [{ data: () => ({
      type: 'wolf-suspicion-history', status: 'committed',
      action: 'sabotage-supplies', source: 'wolf-supply-sabotage',
      sessionId: 's1', requestId: 'wolf-supply-1', cycle: 3,
      actorUid: 'u2', actorRoleId: 'dione-engineer',
      oldSuspicion: 8, increment: 2, newSuspicion: 10,
      roll: 6, total: 16, clueTier: 'traitor-name',
      disclosure: "Give someone the traitor's name.",
      auditId: 'wolf-supply-sabotage-wolf-supply-1',
      createdAt: '2026-09-20T20:00:00.000Z',
    }) }],
  });
  callbacks[2]?.({
    metadata: { fromCache: false },
    docs: [{ id: 'console-1', data: () => ({
      type: 'wolf-hacking-alert', state: 'pending', alertId: 'console-1',
      sessionId: 's1', requestId: 'console-1', action: 'sabotage-console',
      source: 'wolf-console-sabotage', cycle: 3, actorUid: 'u2',
      actorRoleId: 'dione-engineer', auditId: 'wolf-console-sabotage-console-1',
      revision: 1, visitId: 'visit-1', targetShipId: 'dione', targetSystemId: 'reactor',
      targetSystemName: 'Reactor', mode: 'chosen', clueTier: 'name-everyone',
      clueInstruction: 'Nothing.', createdAt: '2026-09-20T20:00:00.000Z',
    }) }],
  });

  expect(onReceipt).toHaveBeenLastCalledWith(null);
  expect(onHistory).toHaveBeenLastCalledWith([]);
  expect(onAlerts).toHaveBeenLastCalledWith(null);
});

it('loads every actor-free notice by its indexed direct document path', async () => {
  const { callbacks, unsubscribeSpies } = captureSessionListener();
  const onNotices = vi.fn();
  const firstNotice = {
    type: 'wolf-hacking-overlay-notice', sessionId: 's1', sequence: 1,
    createdAt: '2026-09-20T20:00:00.000Z',
  };
  const secondNotice = {
    type: 'wolf-hacking-overlay-notice', sessionId: 's1', sequence: 2,
    createdAt: '2026-09-20T20:00:01.000Z',
  };
  vi.mocked(getDocFromServer).mockClear();
  vi.mocked(doc).mockClear();
  vi.mocked(getDocFromServer)
    .mockResolvedValueOnce({
      id: 'notice-000000000001', exists: () => true,
      data: () => firstNotice, metadata: { fromCache: false },
    } as never)
    .mockResolvedValueOnce({
      id: 'notice-000000000002', exists: () => true,
      data: () => secondNotice, metadata: { fromCache: false },
    } as never);
  const stop = subscribePlayerHackingNotices('s1', onNotices);
  callbacks[0]?.({
    exists: () => true,
    metadata: { fromCache: false },
    data: () => ({ type: 'wolf-hacking-notice-feed', sessionId: 's1', noticeCount: 2 }),
  });
  await vi.waitFor(() => expect(onNotices).toHaveBeenLastCalledWith([
    { id: 'notice-000000000001', ...firstNotice },
    { id: 'notice-000000000002', ...secondNotice },
  ]));
  expect(vi.mocked(doc).mock.calls.map(([, path]) => path)).toEqual([
    'sessions/s1/playerHackingNoticeFeeds/current',
    'sessions/s1/playerHackingNotices/notice-000000000001',
    'sessions/s1/playerHackingNotices/notice-000000000002',
  ]);
  expect(vi.mocked(getDocFromServer)).toHaveBeenCalledTimes(2);
  callbacks[0]?.({
    exists: () => true, metadata: { fromCache: false },
    data: () => ({ type: 'wolf-hacking-notice-feed', sessionId: 's1', noticeCount: 1 }),
  });
  expect(onNotices).toHaveBeenLastCalledWith([
    { id: 'notice-000000000001', ...firstNotice },
    { id: 'notice-000000000002', ...secondNotice },
  ]);
  expect(vi.mocked(getDocFromServer)).toHaveBeenCalledTimes(2);
  stop();
  expect(unsubscribeSpies[0]).toHaveBeenCalledOnce();
  callbacks[0]?.({
    exists: () => true, metadata: { fromCache: false },
    data: () => ({ type: 'wolf-hacking-notice-feed', sessionId: 's1', noticeCount: 3 }),
  });
  expect(vi.mocked(getDocFromServer)).toHaveBeenCalledTimes(2);
});

it('fails closed when a direct player notice read contains a private extra field', async () => {
  const { callbacks } = captureSessionListener();
  const onNotices = vi.fn();
  vi.mocked(getDocFromServer).mockReset().mockRejectedValueOnce(new Error('permission-denied'));
  subscribePlayerHackingNotices('s1', onNotices);
  callbacks[0]?.({
    exists: () => true, metadata: { fromCache: false },
    data: () => ({ type: 'wolf-hacking-notice-feed', sessionId: 's1', noticeCount: 1 }),
  });
  await vi.waitFor(() => expect(onNotices).toHaveBeenLastCalledWith(null));
});

it('drops delayed player notice reads after the feed listener is unsubscribed', async () => {
  const { callbacks } = captureSessionListener();
  const onNotices = vi.fn();
  let completeRead!: (snapshot: unknown) => void;
  vi.mocked(getDocFromServer).mockReset().mockImplementation(() => new Promise((resolve) => {
    completeRead = resolve;
  }) as never);
  const stop = subscribePlayerHackingNotices('s1', onNotices);
  callbacks[0]?.({
    exists: () => true, metadata: { fromCache: false },
    data: () => ({ type: 'wolf-hacking-notice-feed', sessionId: 's1', noticeCount: 1 }),
  });
  await vi.waitFor(() => expect(vi.mocked(getDocFromServer)).toHaveBeenCalledOnce());
  stop();
  const callsAtUnsubscribe = onNotices.mock.calls.length;
  completeRead({
    id: 'notice-000000000001', exists: () => true,
    data: () => ({
      type: 'wolf-hacking-overlay-notice', sessionId: 's1', sequence: 1,
      createdAt: '2026-09-20T20:00:00.000Z',
    }),
    metadata: { fromCache: false },
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(onNotices).toHaveBeenCalledTimes(callsAtUnsubscribe);
  expect(onNotices).toHaveBeenLastCalledWith(null);
});

it('rejects malformed player notice feed state before requesting any notice document', () => {
  const { callbacks } = captureSessionListener();
  const onNotices = vi.fn();
  vi.mocked(getDocFromServer).mockClear();
  subscribePlayerHackingNotices('s1', onNotices);
  callbacks[0]?.({
    exists: () => true, metadata: { fromCache: false },
    data: () => ({ type: 'wolf-hacking-notice-feed', sessionId: 's1', noticeCount: 1, actorUid: 'u2' }),
  });
  expect(onNotices).toHaveBeenLastCalledWith(null);
  expect(vi.mocked(getDocFromServer)).not.toHaveBeenCalled();
});

it('hydrates only a valid private Zealotry response and never exposes census identities', () => {
  const { callbacks } = captureSessionListener();
  const onResponse = vi.fn();
  const unsubscribe = subscribeGmZealotryResponse('s1', onResponse);

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'zealotry-response', sessionId: 's1', crisisId: 'zealotry-1',
      crisisRevision: 3, state: 'debated', revision: 2,
      actions: ['pressure', 'investigate'],
      customResponse: 'Keep the response informal.',
      rationale: 'Private context.', loyaltyCensusRevision: 9,
      actorUid: 'u1', updatedAt: timestamp(1767225600, 0), censusEntries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 10 }],
    }),
  });
  expect(onResponse).toHaveBeenCalledWith(expect.objectContaining({
    sessionId: 's1', crisisId: 'zealotry-1', crisisRevision: 3,
    revision: 2, actions: ['pressure', 'investigate'], loyaltyCensusRevision: 9,
  }));
  expect(onResponse.mock.lastCall?.[0]).toHaveProperty('updatedAt', '2026-01-01T00:00:00.000Z');
  expect(onResponse.mock.lastCall?.[0]).not.toHaveProperty('censusEntries');

  callbacks[0]?.({
    metadata: { fromCache: false }, exists: () => true,
    data: () => ({
      type: 'zealotry-response', sessionId: 's1', crisisId: 'zealotry-1',
      crisisRevision: 3, state: 'debated', revision: 3,
      actions: ['leave'], rationale: 'Valid replacement projection.', loyaltyCensusRevision: 9, updatedAt: 'not-a-timestamp',
    }),
  });
  expect(onResponse.mock.lastCall?.[0]).not.toHaveProperty('updatedAt');
  unsubscribe();
  expect(onResponse).toHaveBeenLastCalledWith(null);
});

it('resets the Zealotry response revision gate when a crisis projection is deleted', () => {
  const { callbacks } = captureSessionListener();
  const onResponse = vi.fn();
  subscribeGmZealotryResponse('s1', onResponse);

  callbacks[0]?.({
    metadata: { fromCache: false }, exists: () => true,
    data: () => ({
      type: 'zealotry-response', sessionId: 's1', crisisId: 'zealotry-a',
      crisisRevision: 3, state: 'debated', revision: 2,
      actions: ['pressure'], rationale: 'Crisis A.', loyaltyCensusRevision: null,
    }),
  });
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => false });
  callbacks[0]?.({
    metadata: { fromCache: false }, exists: () => true,
    data: () => ({
      type: 'zealotry-response', sessionId: 's1', crisisId: 'zealotry-b',
      crisisRevision: 1, state: 'debated', revision: 1,
      actions: ['investigate'], rationale: 'Crisis B.', loyaltyCensusRevision: null,
    }),
  });

  expect(onResponse).toHaveBeenNthCalledWith(1, expect.objectContaining({
    crisisId: 'zealotry-a', revision: 2,
  }));
  expect(onResponse).toHaveBeenNthCalledWith(2, null);
  expect(onResponse).toHaveBeenNthCalledWith(3, expect.objectContaining({
    crisisId: 'zealotry-b', revision: 1,
  }));
});

it('resets the Civil Unrest resolution revision gate when the current crisis is deleted', () => {
  const { callbacks } = captureSessionListener();
  const onResolution = vi.fn();
  subscribeGmCivilUnrestResolution('s1', onResolution);
  const base = {
    type: 'civil-unrest-resolution', sessionId: 's1', state: 'debated', crisisRevision: 3,
    revision: 2, presidentResponse: 'Facilitator-recorded response', consequence: 'No automatic change.',
    rationale: 'Private rationale.', recordedBy: 'facilitator',
    grievanceRevisions: [
      { shipId: 'dione', revision: null }, { shipId: 'icebreaker', revision: 1 },
      { shipId: 'shepherd', revision: null }, { shipId: 'quellon', revision: null }, { shipId: 'refinery-124', revision: null },
    ],
    updatedAt: timestamp(1767225600, 0),
  };
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({ ...base, crisisId: 'unrest-a' }) });
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => false });
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({ ...base, crisisId: 'unrest-b', crisisRevision: 1, revision: 1, updatedAt: 'not-a-timestamp' }) });
  expect(onResolution).toHaveBeenNthCalledWith(1, expect.objectContaining({ crisisId: 'unrest-a', revision: 2 }));
  expect(onResolution.mock.calls[0]?.[0]).toHaveProperty('updatedAt', '2026-01-01T00:00:00.000Z');
  expect(onResolution).toHaveBeenNthCalledWith(2, null);
  expect(onResolution).toHaveBeenNthCalledWith(3, expect.objectContaining({ crisisId: 'unrest-b', revision: 1 }));
  expect(onResolution.mock.calls[2]?.[0]).not.toHaveProperty('updatedAt');
});

it('does not replay unchanged crisis projections over facilitator drafts after reconnect', () => {
  const { callbacks } = captureSessionListener();
  let crisisTitleDraft = '';
  const onCrisis = vi.fn((crisis: { readonly title: string } | null) => {
    if (crisis) crisisTitleDraft = crisis.title;
  });
  const onZealotry = vi.fn();
  const onCivilUnrest = vi.fn();
  const stopCrisis = subscribeGmCrisisState('s1', onCrisis);
  const stopZealotry = subscribeGmZealotryResponse('s1', onZealotry);
  const stopCivilUnrest = subscribeGmCivilUnrestResolution('s1', onCivilUnrest);
  const crisis = {
    sessionId: 's1', crisisId: 'zealotry-1', state: 'debated', revision: 4,
    title: 'Current crisis', details: 'Current details', crisisKind: 'religious-zealotry',
    configurationOverride: '', updatedAt: timestamp(1_789_077_000, 900_400_000),
  };
  const zealotry = {
    type: 'zealotry-response', sessionId: 's1', crisisId: 'zealotry-1', crisisRevision: 4,
    state: 'debated', revision: 2, actions: ['investigate'], rationale: 'Recorded response.',
    loyaltyCensusRevision: 3, updatedAt: timestamp(1_789_077_000, 900_400_000),
  };
  const civilUnrest = {
    type: 'civil-unrest-resolution', sessionId: 's1', crisisId: 'unrest-1', crisisRevision: 2,
    state: 'debated', revision: 1, presidentResponse: 'No action.', consequence: 'No change.',
    rationale: 'Recorded response.', recordedBy: 'facilitator',
    grievanceRevisions: [
      { shipId: 'dione', revision: null }, { shipId: 'icebreaker', revision: 1 },
      { shipId: 'shepherd', revision: null }, { shipId: 'quellon', revision: null },
      { shipId: 'refinery-124', revision: null },
    ],
    updatedAt: timestamp(1_789_077_000, 900_400_000),
  };
  const serverSnapshot = (data: object) => ({
    metadata: { fromCache: false }, exists: () => true, data: () => data,
  });

  callbacks[0]?.(serverSnapshot(crisis));
  crisisTitleDraft = 'Unsaved facilitator edit';
  callbacks[0]?.(serverSnapshot({ ...crisis }));
  callbacks[1]?.(serverSnapshot(zealotry));
  callbacks[1]?.(serverSnapshot({ ...zealotry }));
  callbacks[2]?.(serverSnapshot(civilUnrest));
  callbacks[2]?.(serverSnapshot({ ...civilUnrest }));

  expect(crisisTitleDraft).toBe('Unsaved facilitator edit');
  expect(onCrisis).toHaveBeenCalledTimes(1);
  expect(onZealotry).toHaveBeenCalledTimes(1);
  expect(onCivilUnrest).toHaveBeenCalledTimes(1);

  stopCrisis();
  stopZealotry();
  stopCivilUnrest();
});

it('does not let a delayed older census revision overwrite the newer server projection', () => {
  const { callbacks } = captureSessionListener();
  const onCensus = vi.fn();
  subscribeLoyaltyCensus('s1', onCensus);

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'loyalty-census', revision: 8,
      entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 20 }],
    }),
  });
  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      type: 'loyalty-census', revision: 7,
      entries: [{ uid: 'u3', kind: 'fleet-loyalist', suspicion: 1 }],
    }),
  });

  expect(onCensus).toHaveBeenCalledTimes(1);
  expect(onCensus).toHaveBeenLastCalledWith({
    revision: 8,
    entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 20 }],
  });
});

it('keeps the GM Wolf Cult intelligence projection monotonic and clears terminal access loss', () => {
  const { callbacks, errors } = captureSessionListener();
  const onIntelligence = vi.fn();
  const unsubscribe = subscribeGmWolfCultIntelligence('s1', onIntelligence);

  callbacks[0]?.({
    metadata: { fromCache: false }, exists: () => true,
    data: () => ({
      type: 'wolf-cult-intelligences', sessionId: 's1', recipientUid: 'u2',
      visibleToUids: ['gm1'], revision: 2,
      fortressCoordinate: '4454', suppliesCoordinate: '1964',
      agentUid: 'u3', codeWord: 'NIGHTFALL', label: 'WOLF INTEL',
    }),
  });
  callbacks[0]?.({
    metadata: { fromCache: false }, exists: () => true,
    data: () => ({
      type: 'wolf-cult-intelligences', sessionId: 's1', recipientUid: 'u2',
      visibleToUids: ['gm1'], revision: 1,
      fortressCoordinate: '0000', suppliesCoordinate: '5143',
      agentUid: 'u3', codeWord: 'OLD', label: 'WOLF INTEL',
    }),
  });
  expect(onIntelligence).toHaveBeenCalledTimes(1);
  expect(onIntelligence).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 2 }));
  errors[0]?.({ code: 'permission-denied' });
  expect(onIntelligence).toHaveBeenLastCalledWith(null);

  unsubscribe();
  expect(onIntelligence).toHaveBeenLastCalledWith(null);
});

it('waits for current server authorization before hydrating a private Intelligence Agent investigation', () => {
  const { callbacks, errors } = captureSessionListener();
  const onInvestigation = vi.fn();
  const onError = vi.fn();
  const unsubscribe = subscribeIntelligenceInvestigation(
    's1', 'u1', onInvestigation, onError,
  );

  const investigation = {
    type: 'intelligence-investigation', sessionId: 's1', requestId: 'investigate-1',
    cycle: 3, revision: 2, investigatorUid: 'u1', targetUid: 'u2',
    targetDisplayName: 'Target', reportedWolf: true, suspicion: 8, visibleToUids: ['u1'],
  };
  callbacks[0]?.({
    metadata: { fromCache: true },
    exists: () => true,
    data: () => investigation,
  });
  expect(onInvestigation).toHaveBeenCalledTimes(1);
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => investigation });
  expect(onInvestigation).toHaveBeenLastCalledWith({
    type: 'intelligence-investigation', sessionId: 's1', requestId: 'investigate-1',
    cycle: 3, revision: 2, investigatorUid: 'u1', targetUid: 'u2',
    targetDisplayName: 'Target', reportedWolf: true, suspicion: 8,
  });

  callbacks[0]?.({
    exists: () => true,
    data: () => ({
      type: 'intelligence-investigation', sessionId: 's1', requestId: 'malformed-suspicion',
      cycle: 3, revision: 3, investigatorUid: 'u1', targetUid: 'u2',
      targetDisplayName: 'Target', reportedWolf: true, suspicion: 9, visibleToUids: ['u1'],
    }),
  });
  expect(onInvestigation).toHaveBeenLastCalledWith(null);

  callbacks[0]?.({
    exists: () => true,
    data: () => ({
      type: 'intelligence-investigation', sessionId: 's1', requestId: 'forged',
      cycle: 3, revision: 3, investigatorUid: 'u1', targetUid: 'u2',
      targetDisplayName: 'Target', reportedWolf: true, visibleToUids: ['u3'],
      actualWolf: true,
    }),
  });
  expect(onInvestigation).toHaveBeenLastCalledWith(null);

  errors[0]?.({ code: 'permission-denied' });
  expect(onInvestigation).toHaveBeenLastCalledWith(null);
  expect(onError).not.toHaveBeenCalled();
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => investigation });
  expect(onInvestigation).toHaveBeenLastCalledWith(null);
  unsubscribe();
});

it('waits for current server authorization before hydrating private Hummingbird rolls', () => {
  const { callbacks, errors } = captureSessionListener();
  const onHarvest = vi.fn();
  const onError = vi.fn();
  const unsubscribe = subscribeHummingbirdHarvest('s1', 'u1', onHarvest, onError);
  const harvest = {
    sessionId: 's1', ownerUid: 'u1', turn: 2, hostShipId: 'quellon', revision: 1,
    status: 'pending', rolls: [2, 5], requestId: 'harvest-1', createdAt: '2026-09-24T12:00:00.000Z',
  };

  callbacks[0]?.({
    metadata: { fromCache: true }, exists: () => true, data: () => harvest,
  });
  expect(onHarvest).toHaveBeenCalledTimes(1);
  expect(onHarvest).toHaveBeenLastCalledWith(null);
  callbacks[0]?.({
    metadata: { fromCache: false }, exists: () => true, data: () => harvest,
  });
  expect(onHarvest).toHaveBeenLastCalledWith(expect.objectContaining({
    sessionId: 's1', ownerUid: 'u1', rolls: [2, 5], status: 'pending',
  }));

  errors[0]?.({ code: 'permission-denied' });
  expect(onHarvest).toHaveBeenLastCalledWith(null);
  callbacks[0]?.({
    metadata: { fromCache: false }, exists: () => true, data: () => harvest,
  });
  expect(onHarvest).toHaveBeenLastCalledWith(null);
  expect(onError).not.toHaveBeenCalled();
  unsubscribe();
});

it('hydrates the facilitator-only Wolf timing marker and rejects malformed state', () => {
  const { callbacks } = captureSessionListener();
  const onWindow = vi.fn();
  const unsubscribe = subscribeGmWolfAttackWindow('s1', onWindow);

  callbacks[0]?.({
    metadata: { fromCache: true },
    exists: () => true,
    data: () => ({ status: 'due', turn: 1, revision: 1 }),
  });
  expect(onWindow).not.toHaveBeenCalled();

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ status: 'deferred', turn: 2, revision: 2, privateNote: 'omit' }),
  });
  expect(onWindow).toHaveBeenCalledWith({ status: 'deferred', turn: 2, revision: 2 });

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ status: 'unknown', turn: 2, revision: 3 }),
  });
  expect(onWindow).toHaveBeenLastCalledWith(null);
  unsubscribe();
  expect(onWindow).toHaveBeenLastCalledWith(null);
});

it('hydrates the facilitator-only Wolf preparation and keeps revisions monotonic', () => {
  const { callbacks } = captureSessionListener();
  const onPreparation = vi.fn();
  const unsubscribe = subscribeGmWolfAttackPreparation('s1', onPreparation);

  callbacks[0]?.({
    metadata: { fromCache: true },
    exists: () => true,
    data: () => ({ revision: 1, turn: 1, shipIds: ['wolf-fighter-wing'], targetMode: 'manual',
      targetAssignments: [{ cardIndex: 0, targetShipId: 'aegis' }], modifiers: [], notes: 'private' }),
  });
  expect(onPreparation).not.toHaveBeenCalled();
  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ revision: 2, turn: 1, shipIds: ['wolf-fighter-wing'], targetMode: 'pre-rolled',
      targetAssignments: [{ cardIndex: 0, targetShipId: 'aegis' }], modifiers: ['aegis-command-and-control'], notes: 'private' }),
  });
  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ revision: 1, turn: 1, shipIds: ['wolf-fighter-wing'], targetMode: 'manual',
      targetAssignments: [], modifiers: [], notes: 'stale' }),
  });

  expect(onPreparation).toHaveBeenCalledTimes(1);
  expect(onPreparation).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 2, targetMode: 'pre-rolled' }));
  unsubscribe();
  expect(onPreparation).toHaveBeenLastCalledWith(null);
});

it('hydrates the complete GM-private attack state and keeps its revision monotonic', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  const unsubscribe = subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'] as const;
  const privatePreparation = {
    turn: 1, revision: 2, shipIds: [...composition.shipIds], targetMode: 'pre-rolled' as const,
    targetAssignments: [], modifiers: [], notes: 'private facilitator note',
  };
  const aftermath = {
    doctor: { action: 'doctor', actorUid: 'doctor-1', actorRoleId: 'doctor', turn: 1,
      selectedShipIds: ['aegis'], mitigated: [{ shipId: 'aegis', casualtiesBefore: 1,
        casualtiesAfter: 0, casualtiesPrevented: 1, foodSpent: 0, waterSpent: 0 }],
      committedAt: '2026-09-12T22:30:00.000Z' },
    warriorSalvage: { action: 'warrior-salvage', actorUid: 'warrior-1', actorRoleId: 'warrior-captain', turn: 1,
      hostShipId: 'aegis', damageDice: [5, 6], materialsGained: 2, committedAt: '2026-09-12T22:31:00.000Z' },
    scrapClaims: { dione: { shuttleId: 'macaw', actorUid: 'macaw-1', actorRoleId: 'capybara-captain',
      requestId: 'scrap-1', scrap: 1, committedAt: '2026-09-12T22:32:00.000Z' } },
  };
  const calculationReceipt = {
    type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
    generatedAt: '2026-09-12T22:00:00.000Z',
    pursuitPressure: { navigationRevision: 0, groupValues: { 'fleet-1': 4 } },
    composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
    targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
  };
  const canonicalState = (revision: number, currentStep: string) => ({
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision, preparationRevision: 2,
    currentStep, deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: ['starlight'], launchedCraftIds: [], attackId: 'wolf-attack-1',
    parkingReleaseCondition: 'normal-movement-reopened',
    preparation: privatePreparation, calculationReceipt, memberResults: [], aftermath,
  });

  callbacks[0]?.({
    metadata: { fromCache: true },
    exists: () => true,
    data: () => canonicalState(1, 'targeting'),
  });
  expect(onState).not.toHaveBeenCalled();
  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => canonicalState(2, 'targeting'),
  });
  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => canonicalState(3, 'long-range'),
  });
  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ ...canonicalState(1, 'targeting'), type: undefined }),
  });

  expect(onState).toHaveBeenCalledTimes(2);
  expect(onState).toHaveBeenLastCalledWith({
    status: 'declared', turn: 1, revision: 3, preparationRevision: 2,
    attackNumber: 1, parkingReleaseCondition: 'normal-movement-reopened',
    currentStep: 'long-range', deadlineAt: '2026-09-12T23:00:00.000Z',
    airspaceLocked: true, parkedCraftIds: ['starlight'], launchedCraftIds: [],
    attackId: 'wolf-attack-1', preparation: privatePreparation, calculationReceipt, memberResults: [],
    aftermath,
  });

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ ...canonicalState(4, 'long-range'), calculationReceipt: { malformed: true } }),
  });
  expect(onState).toHaveBeenLastCalledWith(null);
  expect(onState).toHaveBeenCalledTimes(3);
  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ ...canonicalState(4, 'long-range'), aftermath: { ...aftermath, privateDice: [6] } }),
  });
  expect(onState).toHaveBeenLastCalledWith(null);
  expect(onState).toHaveBeenCalledTimes(4);
  unsubscribe();
  expect(onState).toHaveBeenLastCalledWith(null);
});

it('hydrates the pre-target Force Field decision without exposing targeting and validates its committed receipt', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'] as const;
  const preparation = { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
    targetAssignments: [], modifiers: [], notes: '' };
  const common = {
    type: 'wolf-attack-state', status: 'declared', turn: 1, preparationRevision: 1,
    currentStep: 'targeting', deadlineAt: '2026-10-03T12:10:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-force-field-1', memberResults: [], preparation,
  };
  const preTargetReceipt = {
    type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'pre-target-force-field',
    generatedAt: '2026-10-03T12:00:00.000Z', targetRing,
    pursuitPressure: { navigationRevision: 1, groupValues: { 'fleet-1': 2 } },
    composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts },
      damageCapacity: composition.damageCapacity },
  };
  const pendingState = {
    ...common, revision: 4, calculationReceipt: preTargetReceipt,
    forceFieldChoice: { status: 'pending', turn: 1, revision: 4, configuredCaptainUid: 'gorg-1',
      hostShipId: 'aegis', dockingRevision: 1, fleetGroupId: 'fleet-1', determinedAt: '2026-10-03T12:00:00.000Z' },
  };

  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => pendingState });
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({
    revision: 4, forceFieldChoice: expect.objectContaining({ status: 'pending', configuredCaptainUid: 'gorg-1' }),
    calculationReceipt: expect.objectContaining({ step: 'pre-target-force-field' }),
  }));
  expect(onState.mock.calls[0]?.[0].calculationReceipt).not.toHaveProperty('targeting');

  const targetingReceipt = {
    ...preTargetReceipt, step: 'targeting',
    targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
  };
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
    ...common, revision: 5, calculationReceipt: targetingReceipt,
    forceFieldChoice: { ...pendingState.forceFieldChoice, status: 'selected', revision: 5,
      targetShipId: 'dione', actorUid: 'gorg-1', requestId: 'force-choice-1', committedAt: '2026-10-03T12:01:00.000Z' },
  }) });
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 5,
    forceFieldChoice: expect.objectContaining({ status: 'selected', targetShipId: 'dione' }) }));

  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
    ...common, revision: 6, calculationReceipt: targetingReceipt,
    forceFieldChoice: { ...pendingState.forceFieldChoice, status: 'selected', revision: 6,
      targetShipId: 'foreign-vessel', actorUid: 'gorg-1', requestId: 'force-choice-1', committedAt: '2026-10-03T12:01:00.000Z' },
  }) });
  expect(onState).toHaveBeenLastCalledWith(null);
});

it('strictly parses the private GM decision summary and rejects unknown decision fields', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'] as const;
  const summary = {
    commander: { status: 'pending', actors: [{ uid: 'commander-1', connected: false }] },
    commandAndControl: { status: 'unavailable', actors: [{ uid: 'xo-1', connected: true }], reason: 'uncharged' },
    forceField: { status: 'not-needed' },
    enrichedWarheads: { status: 'pending', actors: [{ uid: 'xo-1', connected: false }] },
    range: { range: 'long-range', status: 'pending', actors: [{ uid: 'xo-1', connected: true }] },
  };
  const state = {
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision: 2, preparationRevision: 1,
    currentStep: 'targeting', deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-summary', memberResults: [], decisionSummary: summary,
    preparation: { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      generatedAt: '2026-09-12T22:00:00.000Z', pursuitPressure: { navigationRevision: 0, groupValues: {} },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
    },
  };
  const send = (value: unknown) => callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => value });

  send(state);
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: summary }));

  send({ ...state, revision: 3, decisionSummary: { ...summary, commander: { ...summary.commander, leakedDice: [6] } } });
  expect(onState).toHaveBeenLastCalledWith(null);
});

// #596 review S1: a real emulator attack showed the facilitator no attack state
// at all. The server's staged receipt names the attacked group's pursuit
// (`targetGroupId`, `targetGroupValue`; functions/src/index.ts), never the
// `groupValues` map this parser required, so every live attack was dropped.
it.each(['pre-target-force-field', 'targeting'] as const)(
  'delivers a live %s stage whose pursuit names the attacked group, as the server writes it (#596)', (step) => {
    const { callbacks } = captureSessionListener();
    const onState = vi.fn();
    subscribeGmWolfAttackState('s1', onState);
    const composition = firstTurnWolfAttackComposition();
    const targetRing = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'] as const;
    const receipt = {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 2, step,
      generatedAt: '2026-12-04T18:39:14.516Z',
      pursuitPressure: { navigationRevision: 2, targetGroupId: 'fleet-1', targetGroupValue: 4 },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      ...(step === 'pre-target-force-field'
        ? { targetRing: [...targetRing] }
        : { targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0) }),
    };
    callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
      type: 'wolf-attack-state', status: 'declared', turn: 2, revision: 4, preparationRevision: 1,
      currentStep: step === 'pre-target-force-field' ? 'targeting' : 'long-range',
      deadlineAt: '2026-12-04T19:00:00.000Z', airspaceLocked: true,
      parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-live', memberResults: [],
      preparation: { turn: 2, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
        targetAssignments: [], modifiers: [], notes: '' },
      calculationReceipt: receipt,
    }) });

    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ attackId: 'wolf-attack-live', revision: 4 }));
  });

// #596 (596-A3, review S2): once boarding locked AEGIS defence dice, the attack
// waits for the Battle Sheet operator's AEGIS reroll (R2). The facilitator's
// private state says so, and a malformed lock record never hides the attack.
it.each([
  ['locked AEGIS dice and no AEGIS reroll yet', [{ target: 'aegis', securityTeams: 2, lockedRolls: [2, 5] }], {},
    { lockedDice: 2 }],
  ['an AEGIS reroll already chosen', [{ target: 'aegis', securityTeams: 2, lockedRolls: [2, 5] }],
    { aegis: { source: 'aegis', dieIndexes: [0], rolls: [4] } }, undefined],
  ['no AEGIS dice locked', [{ target: 'dione', securityTeams: 1, lockedRolls: [3] }], {}, undefined],
  ['a malformed lock record', 'locked', {}, undefined],
] as const)('reads the pending AEGIS boarding reroll from %s (#596 596-A3)', (_label, locked, rerolls, expected) => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'] as const;
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
    type: 'wolf-attack-state', status: 'declared', turn: 2, revision: 9, preparationRevision: 1,
    currentStep: 'boarding', deadlineAt: '2026-12-04T19:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-live', memberResults: [],
    preparation: { turn: 2, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 2, step: 'targeting',
      generatedAt: '2026-12-04T18:39:14.516Z',
      pursuitPressure: { navigationRevision: 2, targetGroupId: 'fleet-1', targetGroupValue: 4 },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts },
        damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0) },
    boardingLockedDefence: locked, boardingRerollChoices: rerolls,
  }) });

  const state = onState.mock.lastCall?.[0];
  expect(state).toMatchObject({ attackId: 'wolf-attack-live', currentStep: 'boarding' });
  expect(state.pendingAegisBoardingReroll).toEqual(expected);
});

// #596 (range-wait review N3): at the current range the Battle Sheet operator
// assigns the hits of committed support with no fixed target: a used Highwall
// Cannon or Gorgoneion Missile Array, and fighters the Wing Commander or PDF
// Colonel sent in at Short Range. Fixed-target support (Boa, Medium Range
// fighter attacks, Maliades) and passes need no assignment. Malformed records
// read as none and never hide the attack.
const supportChoice = (sourceId: string, range: string, choice: 'used' | 'passed') => ({
  type: 'wolf-range-support-action-choice', status: 'committed', sourceId, range, choice, turn: 2,
  attackId: 'wolf-attack-live', revision: 5, actorUid: 'captain-1', actorRoleId: 'captain', requestId: 'request-1',
});
it.each([
  ['a used Highwall Cannon and Gorgoneion Missile Array', 'long-range', {
    rangeSupportChoices: { 'long-range': { highwall: supportChoice('highwall', 'long-range', 'used'),
      'gorgoneion-missile-array': supportChoice('gorgoneion-missile-array', 'long-range', 'used') } },
  }, ['highwall', 'gorgoneion-missile-array']],
  ['Short Range fighters from both AEGIS wings and the PDF Escort Wing', 'short-range', {
    fighterRangeChoices: { 'short-range': {
      'fighter-wing-alpha': { type: 'wolf-fighter-range-action-choice', status: 'committed', sourceId: 'fighter-wing-alpha',
        range: 'short-range', turn: 2, attackId: 'wolf-attack-live', fighterIndexes: [0, 2] },
      'fighter-wing-bravo': { type: 'wolf-fighter-range-action-choice', status: 'committed', sourceId: 'fighter-wing-bravo',
        range: 'short-range', turn: 2, attackId: 'wolf-attack-live', fighterIndexes: [1] } } },
    escortRangeChoices: { 'short-range': { 'pdf-escort-fighter-wing': { type: 'wolf-escort-range-action-choice',
      status: 'committed', sourceId: 'pdf-escort-fighter-wing', range: 'short-range', fighterIndexes: [0] } } },
  }, ['aegis-alpha-wing', 'aegis-bravo-wing', 'pdf-escort-wing']],
  ['passes, a Boa strike and Short Range fighters held back', 'short-range', {
    rangeSupportChoices: { 'short-range': { highwall: supportChoice('highwall', 'short-range', 'passed'),
      boa: { ...supportChoice('boa', 'short-range', 'used'), targetInstanceId: 'wolf-1', scrapBefore: 2 } } },
    fighterRangeChoices: { 'short-range': { 'fighter-wing-alpha': { type: 'wolf-fighter-range-action-choice',
      status: 'committed', sourceId: 'fighter-wing-alpha', range: 'short-range', fighterIndexes: [] } } },
  }, undefined],
  ['support used at another range', 'medium-range', {
    rangeSupportChoices: { 'long-range': { highwall: supportChoice('highwall', 'long-range', 'used') } },
  }, undefined],
  ['malformed support records', 'long-range', { rangeSupportChoices: 'used', fighterRangeChoices: ['short-range'] },
    undefined],
] as const)('reads the support hits the Battle Sheet operator assigns from %s (#596 range-wait N3)',
  (_label, currentStep, records, expected) => {
    const { callbacks } = captureSessionListener();
    const onState = vi.fn();
    subscribeGmWolfAttackState('s1', onState);
    const composition = firstTurnWolfAttackComposition();
    const targetRing = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'] as const;
    callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
      type: 'wolf-attack-state', status: 'declared', turn: 2, revision: 9, preparationRevision: 1,
      currentStep, deadlineAt: '2026-12-04T19:00:00.000Z', airspaceLocked: true,
      parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-live', memberResults: [],
      preparation: { turn: 2, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
        targetAssignments: [], modifiers: [], notes: '' },
      calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 2, step: 'targeting',
        generatedAt: '2026-12-04T18:39:14.516Z',
        pursuitPressure: { navigationRevision: 2, targetGroupId: 'fleet-1', targetGroupValue: 4 },
        composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts },
          damageCapacity: composition.damageCapacity },
        targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0) },
      ...records,
    }) });

    const state = onState.mock.lastCall?.[0];
    expect(state).toMatchObject({ attackId: 'wolf-attack-live', currentStep });
    expect(state.rangeSupportAssignments).toEqual(expected);
  });

// #596 (boarding-lapse review S3): a 0.5.97 server keeps the general reason in the summary and names the
// support-only wait beside it. The GM tab reads both the support wait and the support whose hits the
// operator assigns, which together drive the facilitator's range-wait section. A characterization of the
// merged parser output the GmConsole S3 test consumes, not test-first.
it('reads a 0.5.97 support-only wait with the support hits the operator assigns (#596 review S3)', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'] as const;
  const range = { range: 'short-range', status: 'pending', actors: [{ uid: 'xo-1', connected: false }],
    actionCount: 0, reason: 'automatic-progress-pending' };
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
    type: 'wolf-attack-state', status: 'declared', turn: 2, revision: 9, preparationRevision: 1,
    currentStep: 'short-range', deadlineAt: '2026-12-04T19:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-live', memberResults: [],
    preparation: { turn: 2, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 2, step: 'targeting',
      generatedAt: '2026-12-04T18:39:14.516Z',
      pursuitPressure: { navigationRevision: 2, targetGroupId: 'fleet-1', targetGroupValue: 4 },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts },
        damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0) },
    decisionSummary: { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
      commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' }, range },
    decisionSummaryRangeReason: { range: 'short-range', reason: 'support-targets-pending' },
    rangeSupportChoices: { 'short-range': { highwall: supportChoice('highwall', 'short-range', 'used') } },
    fighterRangeChoices: { 'short-range': { 'fighter-wing-alpha': { type: 'wolf-fighter-range-action-choice',
      status: 'committed', sourceId: 'fighter-wing-alpha', range: 'short-range', fighterIndexes: [0] } } },
  }) });

  const state = onState.mock.lastCall?.[0];
  expect(state.decisionSummary.range).toEqual({ ...range, reason: 'support-targets-pending' });
  expect(state.rangeSupportAssignments).toEqual(['highwall', 'aegis-alpha-wing']);
});

// #596 (range-wait re-check R-N3): the facilitator's AEGIS weapons list also
// covers ranges where the weapons fired. The server records those only in the
// committed range decision (its weapon actions and their locked dice), so the
// private state reads each committed range's AEGIS hits from there; other
// sources' dice, pass decisions, locked ranges and malformed records add none.
const lockedRoll = (actionId: string, successes: number) => ({
  actionId, sourceId: actionId.replace(/-(long|medium|short)$/, ''), range: 'medium-range', rolls: [], successes,
  damage: successes, damagePerHit: 1,
});
it.each([
  ['fired, passed and locked ranges', {
    'long-range': { status: 'committed', range: 'long-range', weaponActionIds: ['aegis-missile-launchers-long'],
      lock: { range: 'long-range', dice: [lockedRoll('aegis-missile-launchers-long', 1), lockedRoll('highwall-long', 1)] } },
    'medium-range': { status: 'committed', range: 'medium-range',
      weaponActionIds: ['aegis-missile-launchers-medium', 'aegis-point-defence-lasers-medium'],
      lock: { range: 'medium-range', dice: [lockedRoll('aegis-missile-launchers-medium', 2),
        lockedRoll('aegis-point-defence-lasers-medium', 0), lockedRoll('aegis-alpha-wing-medium', 1)] } },
    'short-range': { status: 'locked', range: 'short-range', weaponActionIds: ['aegis-point-defence-lasers-short'],
      lock: { range: 'short-range', dice: [lockedRoll('aegis-point-defence-lasers-short', 2)] } },
  }, [{ range: 'long-range', hits: 1 }, { range: 'medium-range', hits: 2 }]],
  ['a range where the AEGIS weapons passed', {
    'long-range': { status: 'committed', range: 'long-range', weaponActionIds: [],
      lock: { range: 'long-range', dice: [lockedRoll('highwall-long', 1)] } },
  }, undefined],
  ['a malformed decision record', { 'long-range': { status: 'committed', weaponActionIds: 'all' } }, undefined],
  ['a malformed decisions map', 'decided', undefined],
] as const)('reads the AEGIS weapon hits at each committed range from %s (#596 range-wait R-N3)',
  (_label, rangeDecisions, expected) => {
    const { callbacks } = captureSessionListener();
    const onState = vi.fn();
    subscribeGmWolfAttackState('s1', onState);
    const composition = firstTurnWolfAttackComposition();
    const targetRing = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'] as const;
    callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
      type: 'wolf-attack-state', status: 'declared', turn: 2, revision: 9, preparationRevision: 1,
      currentStep: 'boarding', deadlineAt: '2026-12-04T19:00:00.000Z', airspaceLocked: true,
      parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-live', memberResults: [],
      preparation: { turn: 2, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
        targetAssignments: [], modifiers: [], notes: '' },
      calculationReceipt: { type: 'wolf-combat-calculation-stage', version: 1, turn: 2, step: 'targeting',
        generatedAt: '2026-12-04T18:39:14.516Z',
        pursuitPressure: { navigationRevision: 2, targetGroupId: 'fleet-1', targetGroupValue: 4 },
        composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts },
          damageCapacity: composition.damageCapacity },
        targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0) },
      rangeDecisions,
    }) });

    const state = onState.mock.lastCall?.[0];
    expect(state).toMatchObject({ attackId: 'wolf-attack-live', currentStep: 'boarding' });
    expect(state.aegisWeaponsFired).toEqual(expected);
  });

it('#611 delivers the server attack hold, its step and its remedy to the private GM state', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'] as const;
  const state = {
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision: 3, preparationRevision: 1,
    currentStep: 'targeting', deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-hold', memberResults: [],
    preparation: { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      generatedAt: '2026-09-12T22:00:00.000Z', pursuitPressure: { navigationRevision: 0, groupValues: {} },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
    },
    resolutionBlocker: {
      revision: 3, turn: 1, step: 'targeting', recordedAt: '2026-09-12T22:30:00.000Z',
      message: 'The current Dione maintenance authority is missing or malformed.',
      remedy: 'Use Attack progress recovery to enter Long Range.',
    },
  };
  const send = (value: unknown) => callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => value });

  send(state);
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({
    resolutionBlocker: {
      revision: 3, turn: 1, step: 'targeting',
      message: 'The current Dione maintenance authority is missing or malformed.',
      remedy: 'Use Attack progress recovery to enter Long Range.',
    },
  }));

  // A finalization hold recorded before #611 has a message and no step or remedy.
  send({ ...state, revision: 4, resolutionBlocker: { revision: 4, turn: 1, message: 'Held.', recordedAt: 'x' } });
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({
    resolutionBlocker: { revision: 4, turn: 1, message: 'Held.' },
  }));
});

// #596 (596-A9): a boarding hold the facilitator may settle at the table names each boarded ship and its craft.
it('delivers a settleable boarding hold with the ships and craft the settlement covers', () => {
  const holders = [
    { kind: 'ship', id: 'aegis', teamsNow: 2, committed: 2, min: 2, max: 4, allReturned: 4, bounded: true },
    { kind: 'craft', id: 'philia', teamsNow: null, committed: 1, min: 2, max: 3, allReturned: 3, bounded: true },
  ];
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'] as const;
  const state = {
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision: 9, preparationRevision: 1,
    currentStep: 'boarding', deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-hold', memberResults: [],
    preparation: { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      generatedAt: '2026-09-12T22:00:00.000Z', pursuitPressure: { navigationRevision: 0, groupValues: {} },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
    },
    resolutionBlocker: {
      revision: 9, turn: 1, step: 'boarding', recordedAt: '2026-09-12T22:30:00.000Z',
      message: 'The Philia Security Teams record cannot be read, so boarding cannot continue.',
      remedy: 'Resolve this boarding at the table and enter its result with Settle boarding.',
      cause: 'boarding-stored-record',
      // Round 2 (review MF2, MF3): each offered holder carries its counts and bounds for the form.
      settlementTargets: [{ targetShipId: 'aegis', boardingParties: 20, craftIds: ['philia'], holders }],
    },
  };
  const send = (value: unknown) => callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => value });

  send(state);
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({
    resolutionBlocker: {
      revision: 9, turn: 1, step: 'boarding',
      message: 'The Philia Security Teams record cannot be read, so boarding cannot continue.',
      remedy: 'Resolve this boarding at the table and enter its result with Settle boarding.',
      cause: 'boarding-stored-record',
      settlementTargets: [{ targetShipId: 'aegis', boardingParties: 20, craftIds: ['philia'], holders }],
    },
  }));

  // A settlement offer that does not read offers none; the hold itself still shows.
  send({ ...state, revision: 10, resolutionBlocker: { ...state.resolutionBlocker, revision: 10,
    settlementTargets: [{ targetShipId: 'aegis', boardingParties: -1, craftIds: [] }] } });
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({
    resolutionBlocker: {
      revision: 10, turn: 1, step: 'boarding',
      message: 'The Philia Security Teams record cannot be read, so boarding cannot continue.',
      remedy: 'Resolve this boarding at the table and enter its result with Settle boarding.',
    },
  }));
});

// #596 round 2 (review MF2, MF3, S2): an offer whose holders do not read offers no settlement, and the stored
// settlement reaches the facilitator with each holder's Security Teams before and after.
it('offers no settlement whose holders do not read, and delivers the stored settlement to the facilitator', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'] as const;
  const ship = { kind: 'ship', id: 'aegis', teamsNow: 2, committed: 2, min: 2, max: 4, allReturned: 4, bounded: true };
  const blocker = { revision: 9, turn: 1, step: 'boarding', recordedAt: '2026-09-12T22:30:00.000Z',
    message: 'The Philia Security Teams record cannot be read, so boarding cannot continue.',
    remedy: 'Resolve this boarding at the table and enter its result with Settle boarding.',
    cause: 'boarding-stored-record' };
  const settlement = { type: 'wolf-boarding-settlement', attackId: 'wolf-attack-hold', turn: 1, requestId: 'r1',
    actorUid: 'gm-1', reason: 'Resolved at the battle table.', holdMessage: blocker.message, replacedHeldDraw: false,
    settledAt: '2026-09-12T22:40:00.000Z', revision: 10, targets: [{ targetShipId: 'aegis', boardingParties: 20,
      commanderLed: false, survivingBoardingParties: 2, boarderCasualties: 18, damage: 2, securityTeamsBefore: 2,
      securityTeamsCommitted: 2, securityTeamsAllReturned: 4, securityTeamsMin: 2, securityTeamsMax: 4,
      securityTeamsBounded: true, securityTeamsAfter: 3, militiaLeaderKilled: false, frontLineDice: 0,
      craft: [{ shuttleId: 'philia', securityTeamsBefore: null, securityTeamsCommitted: 1, securityTeamsAllReturned: 3,
        securityTeamsMin: 2, securityTeamsMax: 3, securityTeamsBounded: true, securityTeamsAfter: 2 }] }] };
  const state = {
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision: 9, preparationRevision: 1,
    currentStep: 'boarding', deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-hold', memberResults: [],
    preparation: { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      generatedAt: '2026-09-12T22:00:00.000Z', pursuitPressure: { navigationRevision: 0, groupValues: {} },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
    },
  };
  const send = (value: unknown) => callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => value });

  for (const holders of [[], [{ ...ship, min: 5 }], [{ ...ship, kind: 'wing' }], [ship, { ...ship, kind: 'craft', id: 'unknown' }]]) {
    send({ ...state, resolutionBlocker: { ...blocker, settlementTargets: [{ targetShipId: 'aegis', boardingParties: 20,
      craftIds: [], holders }] } });
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ resolutionBlocker: expect.not.objectContaining({
      settlementTargets: expect.anything() }) }));
  }

  send({ ...state, revision: 10, boardingSettlement: settlement });
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ boardingSettlement: {
    attackId: 'wolf-attack-hold', turn: 1, actorUid: 'gm-1', reason: 'Resolved at the battle table.',
    settledAt: '2026-09-12T22:40:00.000Z', replacedHeldDraw: false,
    targets: [{ targetShipId: 'aegis', boardingParties: 20, survivingBoardingParties: 2, damage: 2,
      militiaLeaderKilled: false, holders: [
        { kind: 'ship', id: 'aegis', committed: 2, before: 4, after: 3, bounded: true },
        { kind: 'craft', id: 'philia', committed: 1, before: 3, after: 2, bounded: true }] }] } }));

  // A stored settlement that does not read is left out; the attack still reads.
  send({ ...state, revision: 11, boardingSettlement: { ...settlement, targets: [{ ...settlement.targets[0], securityTeamsAfter: 'three' }] } });
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 11 }));
  expect(onState.mock.lastCall?.[0]).not.toHaveProperty('boardingSettlement');
});

it('keeps a malformed boarding roster visible in the private GM decision summary (server review 15)', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'] as const;
  const summary = {
    commander: { status: 'pending', actors: [] },
    commandAndControl: { status: 'waiting-for-commander', actors: [] },
    forceField: { status: 'not-needed' },
    boarding: { status: 'pending', reason: 'malformed-combat-roster', targets: [] },
  };
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision: 2, preparationRevision: 1,
    currentStep: 'targeting', deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-summary', memberResults: [], decisionSummary: summary,
    preparation: { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      generatedAt: '2026-09-12T22:00:00.000Z', pursuitPressure: { navigationRevision: 0, groupValues: {} },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
    },
  }) });

  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: summary }));
});

it('does not let a delayed older Wolf timing revision overwrite the newer server marker', () => {
  const { callbacks } = captureSessionListener();
  const onWindow = vi.fn();
  subscribeGmWolfAttackWindow('s1', onWindow);

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ status: 'deferred', turn: 2, revision: 2 }),
  });
  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ status: 'due', turn: 1, revision: 1 }),
  });

  expect(onWindow).toHaveBeenCalledTimes(1);
  expect(onWindow).toHaveBeenLastCalledWith({ status: 'deferred', turn: 2, revision: 2 });
});

it('allows equal revision updates, clears deletion, and resets ordering only on a new subscription', () => {
  const first = captureSessionListener();
  const onWindow = vi.fn();
  const unsubscribe = subscribeGmWolfAttackWindow('s1', onWindow);

  first.callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ status: 'due', turn: 1, revision: 2 }),
  });
  first.callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ status: 'resolved', turn: 1, revision: 2 }),
  });
  first.callbacks[0]?.({ exists: () => false });
  first.callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ status: 'due', turn: 1, revision: 1 }),
  });
  first.callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ status: 'deferred', turn: 2, revision: 3 }),
  });
  unsubscribe();

  const second = captureSessionListener();
  subscribeGmWolfAttackWindow('s1', onWindow);
  second.callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ status: 'due', turn: 1, revision: 1 }),
  });

  expect(onWindow.mock.calls).toEqual([
    [{ status: 'due', turn: 1, revision: 2 }],
    [{ status: 'resolved', turn: 1, revision: 2 }],
    [null],
    [{ status: 'deferred', turn: 2, revision: 3 }],
    [null],
    [{ status: 'due', turn: 1, revision: 1 }],
  ]);
});

it('clears a revisioned projection on listener errors without reopening an older revision', () => {
  const callbacks: Array<(snapshot: unknown) => void> = [];
  const errors: Array<(error: unknown) => void> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callbackOrError: unknown, error?: unknown) => {
    const hasOptions = typeof optionsOrCallback !== 'function';
    callbacks.push((hasOptions ? callbackOrError : optionsOrCallback) as (snapshot: unknown) => void);
    errors.push((hasOptions ? error : callbackOrError) as (error: unknown) => void);
    return vi.fn();
  }) as never);
  const onCensus = vi.fn();
  subscribeLoyaltyCensus('s1', onCensus);

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ type: 'loyalty-census', revision: 4, entries: [] }),
  });
  errors[0]?.(new Error('permission denied during demotion'));
  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({ type: 'loyalty-census', revision: 3, entries: [] }),
  });

  expect(onCensus.mock.calls).toEqual([[{ revision: 4, entries: [] }], [null]]);
});

it('hydrates only the typed facilitator Wolf assignment and clears after teardown', () => {
  const { callbacks } = captureSessionListener();
  const onAssignment = vi.fn();
  const unsubscribe = subscribeGmWolfAssignment('s1', onAssignment);

  callbacks[0]?.({
    metadata: { fromCache: true },
    exists: () => true,
    get: () => ({ type: 'wolf-assignment', roleIds: ['admiral'] }),
  });
  expect(onAssignment).not.toHaveBeenCalled();

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: () => ({ type: 'wolf-assignment', roleIds: ['admiral', 'wing-commander'], privateBrief: 'omit' }),
  });
  expect(onAssignment).toHaveBeenCalledWith({ roleIds: ['admiral', 'wing-commander'] });

  callbacks[0]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: () => ({ type: 'wolf-assignment', roleIds: ['roles/admiral'] }),
  });
  expect(onAssignment).toHaveBeenLastCalledWith(null);
  unsubscribe();
  expect(onAssignment).toHaveBeenLastCalledWith(null);
});

it('drops malformed player identities from private loyalty and setup receipt projections', () => {
  const { callbacks } = captureSessionListener();
  const onPrivateLoyalty = vi.fn();
  const onSetupReceipt = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
    onPrivateLoyalty, onSetupReceipt, onError: vi.fn(),
  });

  callbacks[3]?.({
    exists: () => true,
    get: () => ({ kind: 'fleet-loyalist', suspicion: 5, partnerUid: 'players/u2' }),
  });
  callbacks[4]?.({
    docs: [{
      get: () => ({
        source: 'routine-start', playerCount: 8, mode: 'base', rosterIds: ['admiral'],
        pressEligibility: {}, excludedGmCount: 1, wolfCount: 1, wolfRule: 'one-wolf-at-8-13',
        selectedWolfRoleIds: ['admiral'], eligibleRoleIds: ['admiral'], orderedModifiers: [],
        resultCount: 8, loyaltySource: 'automatic-default', request: {}, expectedSetupRevision: 0,
        committedSetupRevision: 1, actorUid: 'players/u1', serverTime: 'now', event: 'game-started',
      }),
    }],
  });

  expect(onPrivateLoyalty).toHaveBeenCalledWith(null);
  expect(onSetupReceipt).toHaveBeenCalledWith(null);
});

it('parses only audience-safe maintenance result fields from member events', () => {
  const onEvents = vi.fn();
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callbackOrError: unknown) => {
    const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : callbackOrError;
    (callback as (snapshot: unknown) => void)({
      docs: [{
        id: 'maintenance-rations-1',
        data: () => ({
          type: 'maintenance', action: 'rations', shipId: 'aegis', shipName: 'AEGIS',
          results: { '2': 'Spent 3 food and 2 water. Ration bonus +9.', hidden: 'deck order' },
          privateNotes: 'facilitator-only note', fingerprint: 'private fingerprint',
          serverRolls: [6, 6], maintenanceRequest: { reply: { result: 'private state' } },
        }),
      }, {
        id: 'maintenance-invalid-1',
        data: () => ({ type: 'maintenance', action: 'unknown', shipId: 'aegis', shipName: 'AEGIS', results: {} }),
      }, {
        id: 'maintenance-legacy-begin',
        data: () => ({ type: 'maintenance', action: 'begin', shipId: 'aegis', shipName: 'AEGIS' }),
      }, {
        id: 'maintenance-legacy-end',
        data: () => ({ type: 'maintenance', action: 'end', shipId: 'aegis', shipName: 'AEGIS' }),
      }, {
        id: 'maintenance-malformed-results',
        data: () => ({ type: 'maintenance', action: 'end', shipId: 'aegis', shipName: 'AEGIS', results: [] }),
      }, {
        id: 'android-proof-1',
        data: () => ({ type: 'android-proof-disclosed', actorUid: 'android-player', requestId: 'android-proof-1', privateCard: 'android' }),
      }, {
        id: 'android-proof-malformed',
        data: () => ({ type: 'android-proof-disclosed', actorUid: 'events/foreign' }),
      }],
    });
    return vi.fn();
  }) as never);

  subscribeSessionEvents('s1', onEvents, vi.fn());

  expect(onEvents).toHaveBeenCalledWith([{
    id: 'maintenance-rations-1', sessionId: 's1', type: 'maintenance',
    shipId: 'aegis', shipName: 'AEGIS', action: 'rations',
    results: { '2': 'Spent 3 food and 2 water. Ration bonus +9.' },
    createdAt: expect.any(String),
  }, {
    id: 'maintenance-legacy-begin', sessionId: 's1', type: 'maintenance',
    shipId: 'aegis', shipName: 'AEGIS', action: 'begin', results: {},
    createdAt: expect.any(String),
  }, {
    id: 'maintenance-legacy-end', sessionId: 's1', type: 'maintenance',
    shipId: 'aegis', shipName: 'AEGIS', action: 'end', results: {},
    createdAt: expect.any(String),
  }, {
    id: 'android-proof-1', sessionId: 's1', type: 'android-proof-disclosed', actorUid: 'android-player',
    createdAt: expect.any(String),
  }]);
  expect(CLIENT_MAINTENANCE_EVENT_ACTIONS).toEqual(SERVER_MAINTENANCE_EVENT_ACTIONS);
  expect(CLIENT_MAINTENANCE_EVENT_RESULT_STEPS).toEqual(SERVER_MAINTENANCE_EVENT_RESULT_STEPS);
  const serialized = JSON.stringify(onEvents.mock.lastCall?.[0]);
  expect(serialized).not.toContain('facilitator-only note');
  expect(serialized).not.toContain('private fingerprint');
  expect(serialized).not.toContain('deck order');
  expect(serialized).not.toContain('private state');
});

it('reconstructs the visible event snapshot once from server document IDs after reconnect', () => {
  const { callbacks } = captureSessionListener();
  const onEvents = vi.fn((events: readonly SessionEvent[]) => {
    void events;
  });
  subscribeSessionEvents('s1', onEvents, vi.fn());

  const eventDoc = (id: string, message: string, payloadId: string) => ({
    id,
    data: () => ({
      id: payloadId,
      type: 'fullscreen-alert',
      sourceRoleName: 'Admiral',
      message,
      createdAt: '2026-09-12T00:00:00.000Z',
    }),
  });
  const serverSnapshot = (docs: readonly unknown[]) => ({
    metadata: { fromCache: false },
    docs,
  });

  callbacks[0]?.(serverSnapshot([
    eventDoc('turn-advanced-1', 'Initial alert', 'payload-event-1'),
    eventDoc('turn-advanced-2', 'Overlapping alert', 'payload-event-2'),
  ]));
  callbacks[0]?.(serverSnapshot([
    eventDoc('turn-advanced-2', 'Overlapping alert', 'spoofed-payload-id'),
    eventDoc('turn-advanced-3', 'Reconnected alert', 'payload-event-3'),
  ]));

  expect(onEvents).toHaveBeenCalledTimes(3);
  expect(onEvents.mock.calls[1]?.[0].map((event) => event.id)).toEqual([
    'turn-advanced-1', 'turn-advanced-2',
  ]);
  expect(onEvents.mock.calls[2]?.[0].map((event) => event.id)).toEqual([
    'turn-advanced-2', 'turn-advanced-3',
  ]);
  expect(onEvents.mock.calls[2]?.[0]).toHaveLength(2);
  expect(onEvents.mock.calls[2]?.[0][0]).toMatchObject({
    id: 'turn-advanced-2',
    message: 'Overlapping alert',
  });
  expect(onEvents.mock.calls[2]?.[0].map((event) => event.id)).not.toContain('payload-event-2');
});

it('hydrates legacy seat labels and factions from the canonical role catalog', () => {
  const onSeats = vi.fn();
  let snapshotNumber = 0;
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callbackOrError: unknown) => {
    const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : callbackOrError;
    snapshotNumber += 1;
    if (snapshotNumber === 3) {
      (callback as (snapshot: unknown) => void)({
        docs: [{
          id: 'admiral',
          data: () => ({ roleId: 'admiral', status: 'open', holderUid: null, claimedAt: null }),
        }],
      });
    } else {
      (callback as (snapshot: unknown) => void)({
        exists: () => true,
        id: 's1',
        data: () => ({}),
        get: () => undefined,
      });
    }
    return vi.fn();
  }) as never);

  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats, onError: vi.fn(),
  });

  expect(onSeats).toHaveBeenCalledWith([
    expect.objectContaining({
      id: 'admiral', roleId: 'admiral', label: 'AEGIS // Admiral', factionId: 'aegis',
    }),
  ]);
});

type SessionSnapshot = {
  readonly exists: () => boolean;
  readonly id: string;
  readonly data: () => Record<string, unknown>;
  readonly metadata?: { readonly fromCache?: boolean };
};

function timestamp(seconds: number, nanoseconds: number) {
  return {
    seconds,
    nanoseconds,
    toMillis: () => seconds * 1_000 + Math.floor(nanoseconds / 1_000_000),
    toDate: () => new Date(seconds * 1_000 + Math.floor(nanoseconds / 1_000_000)),
  };
}

function liveTurnData(
  currentTurn: number,
  state: 'restricted' | 'lifted',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ...sessionData(8),
    phase: 'active',
    currentTurn,
    turnPhase: {
      turn: currentTurn,
      teamPhaseEndsAt: '2026-09-10T12:05:00.000Z',
      openAirspaceEndsAt: '2026-09-10T12:20:00.000Z',
      airspace: { state, tickerActive: true, pressAccess: false },
    },
    ...overrides,
  };
}

function sessionSnapshot(
  data: Record<string, unknown>,
  fromCache?: boolean,
): SessionSnapshot {
  return {
    exists: () => true,
    id: 's1',
    data: () => data,
    ...(fromCache === undefined ? {} : { metadata: { fromCache } }),
  };
}

function captureSessionListener() {
  const callbacks: Array<(snapshot: unknown) => void> = [];
  const errors: Array<(error: unknown) => void> = [];
  const options: unknown[] = [];
  const unsubscribeSpies: Array<ReturnType<typeof vi.fn>> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callbackOrError: unknown, error?: unknown) => {
    const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : callbackOrError;
    const errorCallback = typeof optionsOrCallback === 'function' ? callbackOrError : error;
    options.push(typeof optionsOrCallback === 'function' ? undefined : optionsOrCallback);
    callbacks.push(callback as (snapshot: unknown) => void);
    errors.push((errorCallback as ((error: unknown) => void) | undefined) ?? (() => undefined));
    const unsubscribe = vi.fn();
    unsubscribeSpies.push(unsubscribe);
    return unsubscribe;
  }) as never);
  return { callbacks, errors, options, unsubscribeSpies };
}

it('reconfirms unchanged session and player authority from metadata-only server snapshots after reconnect', () => {
  const authority = { hasServerSessionAuthority: false, authorityVersion: 0 };
  const updatedAt = '2026-09-24T12:00:00.000Z';
  const onSession = vi.fn();
  const onSessionFreshness = vi.fn();
  const onPlayer = vi.fn();
  const onPlayerFreshness = vi.fn();
  const onSeats = vi.fn();
  const handlers = {
    onSession, onSessionFreshness, onPlayer, onPlayerFreshness, onSeats,
    onKicked: vi.fn(), onError: vi.fn(), sessionSnapshotAuthority: authority,
  };
  const playerData = {
    role: 'player', displayName: 'Current', seatId: null, connected: true,
    joinedAt: '2026-09-24T11:00:00.000Z',
  };
  const playerSnapshot = (fromCache: boolean) => ({
    metadata: { fromCache },
    exists: () => true,
    get: (field: string) => playerData[field as keyof typeof playerData],
    data: () => playerData,
  });
  const first = captureSessionListener();
  const stopFirst = subscribeSessionState('s1', 'u1', handlers);
  expect(first.options.slice(0, 3)).toEqual([
    { includeMetadataChanges: true },
    { includeMetadataChanges: true },
    { includeMetadataChanges: true },
  ]);
  first.callbacks[0]?.(sessionSnapshot({ ...sessionData(8), updatedAt }, false));
  first.callbacks[1]?.(playerSnapshot(false));
  first.callbacks[2]?.({ metadata: { fromCache: false }, docs: [] });
  stopFirst();

  const second = captureSessionListener();
  subscribeSessionState('s1', 'u1', handlers);
  second.callbacks[0]?.(sessionSnapshot({ ...sessionData(8), updatedAt }, true));
  second.callbacks[1]?.(playerSnapshot(true));
  second.callbacks[2]?.({ metadata: { fromCache: true }, docs: [] });
  expect(onSessionFreshness).toHaveBeenLastCalledWith(true);
  expect(onPlayerFreshness).toHaveBeenLastCalledWith(true);
  onSession.mockClear();
  onSessionFreshness.mockClear();
  onPlayer.mockClear();
  onPlayerFreshness.mockClear();
  onSeats.mockClear();

  // The backend data has not changed. Firestore still sends a metadata-only
  // fromCache:false event once the existing document is confirmed by server.
  second.callbacks[0]?.(sessionSnapshot({ ...sessionData(8), updatedAt }, false));
  second.callbacks[1]?.(playerSnapshot(false));
  second.callbacks[2]?.({ metadata: { fromCache: false }, docs: [] });

  expect(onSessionFreshness).toHaveBeenLastCalledWith(true);
  expect(onPlayerFreshness).toHaveBeenLastCalledWith(true);
  expect(onSession).not.toHaveBeenCalled();
  expect(onPlayer).toHaveBeenCalledTimes(1);
  expect(onSeats).toHaveBeenCalledTimes(1);
});

it('publishes server-confirmed reconnect data when updatedAt is unchanged or missing', async () => {
  const authority = { hasServerSessionAuthority: false, authorityVersion: 0 };
  const updatedAt = '2026-09-24T12:00:00.000Z';
  const onSession = vi.fn();
  const onSessionFreshness = vi.fn();
  const handlers = {
    onSession, onSessionFreshness,
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    sessionSnapshotAuthority: authority,
  };
  const shuttleControl = (holderUid: string, revision: number) => ({
    starlight: {
      shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u1', holderUid, revision,
    },
  });
  const first = captureSessionListener();
  const stopFirst = subscribeSessionState('s1', 'u1', handlers);
  first.callbacks[0]?.(sessionSnapshot({ ...sessionData(8), updatedAt, shuttleControl: shuttleControl('u1', 1) }, false));
  expect(onSession.mock.lastCall?.[0].shuttleControl?.starlight?.holderUid).toBe('u1');
  stopFirst();

  const second = captureSessionListener();
  subscribeSessionState('s1', 'u1', handlers);
  second.callbacks[0]?.(sessionSnapshot({ ...sessionData(8), updatedAt, shuttleControl: shuttleControl('u1', 1) }, true));
  vi.mocked(getDocFromServer).mockReset().mockResolvedValueOnce(
    sessionSnapshot({ ...sessionData(8), updatedAt, shuttleControl: shuttleControl('u2', 2) }, false) as never,
  );
  second.callbacks[0]?.(sessionSnapshot({ ...sessionData(8), updatedAt, shuttleControl: shuttleControl('u2', 2) }, false));

  await vi.waitFor(() => expect(onSession.mock.lastCall?.[0].shuttleControl?.starlight?.holderUid).toBe('u2'));
  expect(onSessionFreshness).toHaveBeenLastCalledWith(true);

  onSession.mockClear();
  const unversionedData: Record<string, unknown> = {
    ...sessionData(8), shuttleControl: shuttleControl('u3', 3),
  };
  delete unversionedData.updatedAt;
  vi.mocked(getDocFromServer).mockResolvedValueOnce(sessionSnapshot(unversionedData, false) as never);
  second.callbacks[0]?.(sessionSnapshot(unversionedData, false));
  await vi.waitFor(() => expect(onSession.mock.lastCall?.[0].shuttleControl?.starlight?.holderUid).toBe('u3'));
  expect(onSessionFreshness).toHaveBeenLastCalledWith(true);
});

it('requests metadata-only server confirmation for every session, role, mission, and candidate listener', () => {
  const { options } = captureSessionListener();
  const handler = vi.fn();
  const stop = subscribeSessionState('projection-options', 'projection-player', {
    onSession: handler,
    onSessionFreshness: handler,
    sessionSnapshotAuthority: { hasServerSessionAuthority: false },
    onPlayer: handler,
    onPlayerFreshness: handler,
    onKicked: handler,
    onSeats: handler,
    onPlayerDiscovery: handler,
    onGmDiscovery: handler,
    onPrivateLoyalty: handler,
    onWolfCultIntelligence: handler,
    onArbourVision: handler,
    onRoleBrief: handler,
    onAwayMissionHandPointer: handler,
    onAwayMissionHand: handler,
    onAwayMissionHandPointers: handler,
    onAwayMissionHands: handler,
    onGmAwayMissionHandPointers: handler,
    onCommissarPurgeAuthority: handler,
    onFacilitatorRuleCall: handler,
    onSetupReceipt: handler,
    onError: handler,
  });

  expect(options.length).toBeGreaterThan(10);
  expect(options.every((value) => value &&
    (value as { readonly includeMetadataChanges?: boolean }).includeMetadataChanges === true)).toBe(true);
  stop();
});

it('does not expose cached role, loyalty, or GM setup projections before current server authorization', () => {
  const { callbacks } = captureSessionListener();
  const onPrivateLoyalty = vi.fn();
  const onRoleBrief = vi.fn();
  const onSetupReceipt = vi.fn();
  const stop = subscribeSessionState('private-cache-reconnect', 'private-cache-player', {
    onSession: vi.fn(),
    onPlayer: vi.fn(),
    onKicked: vi.fn(),
    onSeats: vi.fn(),
    onPrivateLoyalty,
    onRoleBrief,
    onSetupReceipt,
    onError: vi.fn(),
  });

  callbacks[3]?.({
    metadata: { fromCache: true },
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'wolf-agent', suspicion: 0 }),
  });
  callbacks[4]?.({ metadata: { fromCache: true }, exists: () => true, data: () => ({}) });
  callbacks[5]?.({ metadata: { fromCache: true }, docs: [] });

  expect(onPrivateLoyalty).not.toHaveBeenCalled();
  expect(onRoleBrief).not.toHaveBeenCalled();
  expect(onSetupReceipt).not.toHaveBeenCalled();
  stop();
});

it('suppresses delayed older lifecycle snapshots at the session listener boundary', () => {
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });

  callbacks[0]?.(sessionSnapshot(liveTurnData(2, 'restricted')));
  callbacks[0]?.(sessionSnapshot(liveTurnData(1, 'lifted', {
    updatedAt: '2026-01-01T00:00:01.000Z',
  })));

  expect(onSession).toHaveBeenCalledTimes(1);
  expect(onSession.mock.lastCall?.[0]).toMatchObject({ currentTurn: 2 });
});

it.each(['captain', 'commissar'] as const)(
  'keeps the %s authority listener alive while its eligible document is absent and later changes',
  (role) => {
    const { callbacks } = captureSessionListener();
    const onAuthority = vi.fn();
    subscribeSessionState('s1', 'u1', {
      onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
      onCommissarPurgeAuthority: onAuthority,
    });
    const authorityPath = callbacks[3];
    authorityPath?.({ exists: () => false, metadata: { fromCache: false } });
    authorityPath?.({
      exists: () => true,
      metadata: { fromCache: false },
      data: () => role === 'captain'
        ? {
          type: 'commissar-purge-authority', sessionId: 's1', role,
          captainRoleId: 'icebreaker-captain', shipId: 'icebreaker', revision: 1,
          consented: false, usedThisTurn: false,
        }
        : { type: 'commissar-purge-authority', sessionId: 's1', role, revision: 1, consents: {}, ledger: {} },
    });
    authorityPath?.({
      exists: () => true,
      metadata: { fromCache: false },
      data: () => role === 'captain'
        ? {
          type: 'commissar-purge-authority', sessionId: 's1', role,
          captainRoleId: 'icebreaker-captain', shipId: 'icebreaker', revision: 2,
          consented: true, consentTurn: 1, consentVesselRevision: 0, usedThisTurn: false,
        }
        : {
          type: 'commissar-purge-authority', sessionId: 's1', role, revision: 2,
          consents: { icebreaker: { turn: 1, captainRoleId: 'icebreaker-captain', vesselRevision: 0 } },
          ledger: {},
        },
    });
    expect(onAuthority).toHaveBeenNthCalledWith(1, null);
    expect(onAuthority).toHaveBeenNthCalledWith(2, expect.objectContaining({ role, revision: 1 }));
    expect(onAuthority).toHaveBeenNthCalledWith(3, expect.objectContaining({ role, revision: 2 }));
  },
);

it('keeps the unrest and survivors each private Commissar view was consented at (#623)', () => {
  const { callbacks } = captureSessionListener();
  const onAuthority = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    onCommissarPurgeAuthority: onAuthority,
  });
  const authorityPath = callbacks[3];
  authorityPath?.({
    exists: () => true, metadata: { fromCache: false },
    data: () => ({
      type: 'commissar-purge-authority', sessionId: 's1', role: 'captain',
      captainRoleId: 'icebreaker-captain', shipId: 'icebreaker', revision: 4, consented: true,
      consentTurn: 1, consentVesselRevision: 0, consentUnrest: 2, consentSurvivors: 40000, usedThisTurn: false,
    }),
  });
  authorityPath?.({
    exists: () => true, metadata: { fromCache: false },
    data: () => ({
      type: 'commissar-purge-authority', sessionId: 's1', role: 'commissar', revision: 4, ledger: {},
      consents: { icebreaker: { turn: 1, captainRoleId: 'icebreaker-captain', vesselRevision: 0, unrest: 2, survivors: 40000 } },
    }),
  });
  expect(onAuthority).toHaveBeenNthCalledWith(1, expect.objectContaining({ consentUnrest: 2, consentSurvivors: 40000 }));
  expect(onAuthority).toHaveBeenNthCalledWith(2, expect.objectContaining({
    consents: { icebreaker: { turn: 1, captainRoleId: 'icebreaker-captain', vesselRevision: 0, unrest: 2, survivors: 40000 } },
  }));
});

it('rejects a delayed older server snapshot in the same lifecycle window', () => {
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });

  callbacks[0]?.(sessionSnapshot(liveTurnData(2, 'lifted', {
    updatedAt: timestamp(1_789_077_000, 900_400_000),
    setupRevision: 8,
    chartSelectionLocked: true,
    activeRoleIds: ['admiral'],
    shipResources: { aegis: { ore: 9, fuel: 4, food: 3, water: 2, materials: 1, securityTeams: 0 } },
  })));
  callbacks[0]?.(sessionSnapshot(liveTurnData(2, 'lifted', {
    updatedAt: timestamp(1_789_076_999, 900_400_000),
    setupRevision: 7,
    chartSelectionLocked: false,
    activeRoleIds: ['wing-commander'],
    shipResources: { aegis: { ore: 1, fuel: 0, food: 0, water: 0, materials: 0, securityTeams: 0 } },
  })));

  expect(onSession).toHaveBeenCalledTimes(1);
  expect(onSession.mock.lastCall?.[0]).toMatchObject({
    setupRevision: 8,
    chartSelectionLocked: true,
    activeRoleIds: ['admiral'],
    shipResources: { aegis: expect.objectContaining({ ore: 9 }) },
  });
});

it('confirms same-millisecond callbacks instead of trusting truncated timestamp order', async () => {
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  vi.mocked(getDocFromServer).mockReset().mockResolvedValue(sessionSnapshot(
    liveTurnData(2, 'lifted', {
      updatedAt: timestamp(1_789_077_000, 900_400_000),
      shipResources: { aegis: { ore: 9 } },
    }), false,
  ) as never);
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });

  callbacks[0]?.(sessionSnapshot(
    liveTurnData(2, 'lifted', {
      updatedAt: timestamp(1_789_077_000, 900_100_000),
      shipResources: { aegis: { ore: 1 } },
    }),
    false,
  ));
  callbacks[0]?.(sessionSnapshot(
    liveTurnData(2, 'lifted', {
      updatedAt: timestamp(1_789_077_000, 900_400_000),
      shipResources: { aegis: { ore: 9 } },
    }),
    false,
  ));
  callbacks[0]?.(sessionSnapshot(
    liveTurnData(2, 'lifted', {
      updatedAt: timestamp(1_789_077_000, 900_200_000),
      shipResources: { aegis: { ore: 2 } },
    }),
    false,
  ));

  await vi.waitFor(() => expect(onSession).toHaveBeenCalledTimes(2));
  expect(onSession.mock.lastCall?.[0]).toMatchObject({
    shipResources: { aegis: expect.objectContaining({ ore: 9 }) },
  });
});

it('accepts server-confirmed session content with an equal trusted cursor', async () => {
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  const cursor = timestamp(1_789_077_000, 900_400_000);
  vi.mocked(getDocFromServer).mockReset().mockResolvedValueOnce(sessionSnapshot(
    liveTurnData(2, 'lifted', {
      updatedAt: cursor,
      shipResources: { aegis: { ore: 1 } },
    }), false,
  ) as never);
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });

  callbacks[0]?.(sessionSnapshot(
    liveTurnData(2, 'lifted', {
      updatedAt: cursor,
      shipResources: { aegis: { ore: 9 } },
    }), false,
  ));
  callbacks[0]?.(sessionSnapshot(
    liveTurnData(2, 'lifted', {
      updatedAt: cursor,
      shipResources: { aegis: { ore: 1 } },
    }), false,
  ));

  await vi.waitFor(() => expect(onSession).toHaveBeenCalledTimes(2));
  expect(onSession.mock.lastCall?.[0]).toMatchObject({
    shipResources: { aegis: expect.objectContaining({ ore: 1 }) },
  });
});

it('confirms an equal-cursor listener payload after a newer callable result before publishing it', async () => {
  const sessionId = 'equal-cursor-callable-race';
  const uid = 'callable-race-player';
  const updatedAt = timestamp(1_789_040_000, 0);
  const newerData = liveTurnData(2, 'lifted', {
    updatedAt, shipResources: { aegis: { ore: 9 } },
  });
  const olderData = liveTurnData(2, 'lifted', {
    updatedAt, shipResources: { aegis: { ore: 1 } },
  });
  expect(acceptCallableSessionAuthority(sessionFrom(sessionId, newerData), uid)).toBe(true);
  vi.mocked(getDocFromServer).mockReset().mockResolvedValue(
    { ...sessionSnapshot(newerData, false), id: sessionId } as never,
  );

  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  const onSessionFreshness = vi.fn();
  subscribeSessionState(sessionId, uid, {
    sessionSnapshotAuthority: sessionSnapshotAuthorityFor(sessionId, uid),
    onSession, onSessionFreshness,
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });
  callbacks[0]?.(sessionSnapshot(olderData, false));

  await vi.waitFor(() => expect(getDocFromServer).toHaveBeenCalledOnce());
  expect(onSession).not.toHaveBeenCalled();
  expect(onSessionFreshness).toHaveBeenLastCalledWith(true);
});

it('accepts a current server write whose stored updatedAt moved backward', async () => {
  const olderCursor = timestamp(1_789_077_000, 100_000_000);
  const newerCursor = timestamp(1_789_077_000, 900_000_000);
  const newerData = liveTurnData(2, 'lifted', {
    updatedAt: olderCursor, shipResources: { aegis: { ore: 9 } },
  });
  vi.mocked(getDocFromServer).mockReset().mockResolvedValueOnce(
    sessionSnapshot(newerData, false) as never,
  );
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });
  callbacks[0]?.(sessionSnapshot(liveTurnData(2, 'lifted', {
    updatedAt: newerCursor, shipResources: { aegis: { ore: 1 } },
  }), false));
  callbacks[0]?.(sessionSnapshot(newerData, false));

  await vi.waitFor(() => expect(onSession).toHaveBeenCalledTimes(2));
  expect(onSession.mock.lastCall?.[0]).toMatchObject({
    shipResources: { aegis: expect.objectContaining({ ore: 9 }) },
  });
});

it('raises the cursor floor after a confirmed server read before a delayed intermediate listener event', async () => {
  const t1 = timestamp(1_789_077_000, 100_000_000);
  const t2 = timestamp(1_789_077_000, 200_000_000);
  const t3 = timestamp(1_789_077_000, 300_000_000);
  const dataFor = (ore: number, updatedAt: ReturnType<typeof timestamp>) =>
    liveTurnData(2, 'lifted', { updatedAt, shipResources: { aegis: { ore } } });
  const confirmed = dataFor(9, t3);
  vi.mocked(getDocFromServer).mockReset().mockResolvedValue(sessionSnapshot(confirmed, false) as never);
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });
  callbacks[0]?.(sessionSnapshot(dataFor(1, t1), false));
  callbacks[0]?.(sessionSnapshot(dataFor(2, t1), false));
  await vi.waitFor(() => expect(onSession).toHaveBeenCalledTimes(2));
  expect(onSession.mock.lastCall?.[0]).toMatchObject({
    shipResources: { aegis: expect.objectContaining({ ore: 9 }) },
  });

  callbacks[0]?.(sessionSnapshot(dataFor(2, t2), false));
  expect(getDocFromServer).toHaveBeenCalledTimes(2);
  await Promise.resolve();
  expect(onSession).toHaveBeenCalledTimes(2);
  expect(onSession.mock.lastCall?.[0]).toMatchObject({
    shipResources: { aegis: expect.objectContaining({ ore: 9 }) },
  });
});

it('does not restore freshness from a duplicate while ambiguous confirmation is pending', async () => {
  const cursor = timestamp(1_789_077_000, 100_000_000);
  const dataForOre = (ore: number) => liveTurnData(2, 'lifted', {
    updatedAt: cursor, shipResources: { aegis: { ore } },
  });
  let completeRead!: (snapshot: unknown) => void;
  vi.mocked(getDocFromServer).mockReset().mockImplementationOnce(() =>
    new Promise<unknown>((resolve) => { completeRead = resolve; }) as never);
  const { callbacks } = captureSessionListener();
  const onSessionFreshness = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onSessionFreshness,
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });
  callbacks[0]?.(sessionSnapshot(dataForOre(1), false));
  callbacks[0]?.(sessionSnapshot(dataForOre(2), false));
  expect(onSessionFreshness).toHaveBeenLastCalledWith(false);
  callbacks[0]?.(sessionSnapshot(dataForOre(1), false));
  expect(onSessionFreshness).toHaveBeenLastCalledWith(false);

  completeRead(sessionSnapshot(dataForOre(2), false));
  await vi.waitFor(() => expect(onSessionFreshness).toHaveBeenLastCalledWith(true));
});

it('re-reads after another ambiguous callback arrives during server confirmation', async () => {
  const cursor = timestamp(1_789_077_000, 900_400_000);
  const dataForOre = (ore: number) => liveTurnData(2, 'lifted', {
    updatedAt: cursor, shipResources: { aegis: { ore } },
  });
  let completeFirst!: (snapshot: unknown) => void;
  vi.mocked(getDocFromServer).mockReset()
    .mockImplementationOnce(() => new Promise<unknown>((resolve) => { completeFirst = resolve; }) as never)
    .mockResolvedValueOnce(sessionSnapshot(dataForOre(3), false) as never);

  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });
  callbacks[0]?.(sessionSnapshot(dataForOre(1), false));
  callbacks[0]?.(sessionSnapshot(dataForOre(2), false));
  callbacks[0]?.(sessionSnapshot(dataForOre(3), false));
  expect(onSession).toHaveBeenCalledTimes(1);
  expect(getDocFromServer).toHaveBeenCalledTimes(1);

  completeFirst(sessionSnapshot(dataForOre(2), false));
  await vi.waitFor(() => expect(getDocFromServer).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(onSession).toHaveBeenCalledTimes(2));
  expect(onSession.mock.lastCall?.[0]).toMatchObject({
    shipResources: { aegis: expect.objectContaining({ ore: 3 }) },
  });
});

it('discards an in-flight confirmation after a newer callable result is accepted', async () => {
  const sessionId = 'confirmation-callable-race';
  const uid = 'confirmation-player';
  // The callable returns ISO milliseconds while the listener sees the raw
  // Firestore nanoseconds for the same stored updatedAt value.
  const cursor = timestamp(1_789_077_000, 900_400_000);
  const dataForOre = (ore: number) => liveTurnData(2, 'lifted', {
    updatedAt: cursor, shipResources: { aegis: { ore } },
  });
  const snapshotForOre = (ore: number) => ({
    ...sessionSnapshot(dataForOre(ore), false), id: sessionId,
  });
  let completeFirst!: (snapshot: unknown) => void;
  vi.mocked(getDocFromServer).mockReset()
    .mockImplementationOnce(() => new Promise<unknown>((resolve) => { completeFirst = resolve; }) as never)
    .mockResolvedValueOnce(snapshotForOre(3) as never);

  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  const onSessionFreshness = vi.fn();
  subscribeSessionState(sessionId, uid, {
    sessionSnapshotAuthority: sessionSnapshotAuthorityFor(sessionId, uid),
    onSession, onSessionFreshness,
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });
  callbacks[0]?.(snapshotForOre(1));
  callbacks[0]?.(snapshotForOre(2));
  expect(getDocFromServer).toHaveBeenCalledTimes(1);
  expect(acceptCallableSessionAuthority(sessionFrom(sessionId, dataForOre(3)), uid)).toBe(true);

  completeFirst(snapshotForOre(2));
  await vi.waitFor(() => expect(getDocFromServer).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(onSessionFreshness).toHaveBeenLastCalledWith(true));
  expect(onSession).toHaveBeenCalledTimes(1);
  expect(onSession.mock.lastCall?.[0]).toMatchObject({
    shipResources: { aegis: expect.objectContaining({ ore: 1 }) },
  });
});

it('keeps an ambiguous session stale when server confirmation fails', async () => {
  const cursor = timestamp(1_789_077_000, 900_000_000);
  const dataForOre = (ore: number) => liveTurnData(2, 'lifted', {
    updatedAt: cursor, shipResources: { aegis: { ore } },
  });
  vi.mocked(getDocFromServer).mockReset().mockRejectedValueOnce(new Error('unavailable'));
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  const onSessionFreshness = vi.fn();
  const onError = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession, onSessionFreshness, onError,
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
  });
  callbacks[0]?.(sessionSnapshot(dataForOre(1), false));
  callbacks[0]?.(sessionSnapshot(dataForOre(2), false));

  await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
  expect(onSession).toHaveBeenCalledTimes(1);
  expect(onSessionFreshness).toHaveBeenLastCalledWith(false);
});

it('confirms unversioned content and rejects a delayed older payload after a trusted cursor upgrade', async () => {
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  vi.mocked(getDocFromServer).mockReset();
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });

  const legacy = liveTurnData(2, 'restricted');
  delete legacy.updatedAt;
  callbacks[0]?.(sessionSnapshot(legacy));
  const repeatedLegacy = liveTurnData(2, 'restricted', { setupRevision: 3 });
  delete repeatedLegacy.updatedAt;
  vi.mocked(getDocFromServer).mockResolvedValueOnce(sessionSnapshot(repeatedLegacy, false) as never);
  callbacks[0]?.(sessionSnapshot(repeatedLegacy));
  await vi.waitFor(() => expect(onSession).toHaveBeenCalledTimes(2));
  const trusted = liveTurnData(2, 'restricted', {
    updatedAt: '2026-09-10T12:10:00.000Z', setupRevision: 8,
  });
  vi.mocked(getDocFromServer).mockResolvedValueOnce(sessionSnapshot(trusted, false) as never);
  callbacks[0]?.(sessionSnapshot(trusted));
  await vi.waitFor(() => expect(onSession).toHaveBeenCalledTimes(3));
  const unversioned = liveTurnData(2, 'restricted', { setupRevision: 7 });
  delete unversioned.updatedAt;
  vi.mocked(getDocFromServer).mockResolvedValueOnce(sessionSnapshot(trusted, false) as never);
  callbacks[0]?.(sessionSnapshot(unversioned));

  await vi.waitFor(() => expect(getDocFromServer).toHaveBeenCalledTimes(3));
  expect(onSession).toHaveBeenCalledTimes(3);
  expect(onSession.mock.lastCall?.[0]).toMatchObject({ setupRevision: 8 });
});

it('does not let a delayed cache snapshot overwrite an accepted callable reply', () => {
  const sessionId = 'callable-race';
  const uid = 'callable-player';
  const callableSession = sessionFrom(sessionId, liveTurnData(2, 'lifted', {
    name: 'Fresh callable table',
    updatedAt: '2026-09-10T12:10:00.000Z',
  }));
  expect(acceptCallableSessionAuthority(callableSession, uid)).toBe(true);

  const { callbacks } = captureSessionListener();
  let displayedSession = callableSession;
  const onSession = vi.fn();
  subscribeSessionState(sessionId, uid, {
    sessionSnapshotAuthority: sessionSnapshotAuthorityFor(sessionId, uid),
    onSession: (next) => {
      displayedSession = next;
      onSession(next);
    },
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });

  callbacks[0]?.(sessionSnapshot(liveTurnData(1, 'restricted', {
    name: 'Delayed cached table',
    updatedAt: timestamp(1_789_076_999, 900_000_000),
  }), true));

  expect(onSession).not.toHaveBeenCalled();
  expect(displayedSession.name).toBe('Fresh callable table');
});

it('renders an initial cached session while marking it stale until server authority arrives', () => {
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  const onFreshness = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    onSessionFreshness: onFreshness,
  });

  callbacks[0]?.(sessionSnapshot(liveTurnData(1, 'restricted', { shipResources: { aegis: { ore: 2 } } }), true));
  callbacks[0]?.(sessionSnapshot(liveTurnData(1, 'restricted', { shipResources: { aegis: { ore: 3 } } }), false));

  expect(onSession).toHaveBeenCalledTimes(2);
  expect(onSession.mock.calls[0]?.[0]).toMatchObject({ shipResources: { aegis: { ore: 2 } } });
  expect(onSession.mock.lastCall?.[0]).toMatchObject({ shipResources: { aegis: { ore: 3 } } });
  expect(onFreshness.mock.calls).toEqual([[false], [true]]);
});

it('does not let a late cached callback overwrite accepted server authority', () => {
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  const onFreshness = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    onSessionFreshness: onFreshness,
  });

  callbacks[0]?.(sessionSnapshot(liveTurnData(2, 'lifted', { shipResources: { aegis: { ore: 3 } } }), false));
  callbacks[0]?.(sessionSnapshot(liveTurnData(2, 'lifted', { shipResources: { aegis: { ore: 1 } } }), true));

  expect(onSession).toHaveBeenCalledTimes(1);
  expect(onSession.mock.lastCall?.[0]).toMatchObject({ shipResources: { aegis: { ore: 3 } } });
  expect(onFreshness.mock.calls).toEqual([[true]]);
});

it('does not hydrate the organiser map from cache or a callback after read authority is denied', () => {
  const { callbacks, errors } = captureSessionListener();
  const onGmDiscovery = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    onGmDiscovery,
  });
  const snapshot = (fromCache: boolean) => ({
    metadata: { fromCache }, exists: () => true,
    data: () => ({
      shipGalacticCoordinates: { aegis: '5143' },
      shipNavigationLogs: { aegis: [] },
      knownSystems: { 'system-17': '8378' },
      organiserSites: {},
      pursuitDistances: { aegis: 1 },
      pursuitGroups: { 'fleet-1': 2 },
      shipFleetGroupIds: { aegis: 'fleet-1' },
      revision: 8,
      sessionId: 's1',
      voyage33MovementSessionId: 's1',
      voyage33Movement: {
        id: 'voyage-33-0', coordinate: '1413', revision: 7,
        jumpState: { lastJumpTurn: 2, emergencyJumpUsed: false },
      },
      pursuitEmergencyWindow: {
        type: 'pursuit-emergency-window', status: 'offered', cycle: 3,
        navigationRevision: 42, groupIds: ['fleet-1'], openedAt: '2026-09-28T12:00:00.000Z',
      },
    }),
  });
  callbacks[2]?.(snapshot(true));
  expect(onGmDiscovery).toHaveBeenLastCalledWith(null);
  callbacks[2]?.(snapshot(false));
  expect(onGmDiscovery).toHaveBeenCalledWith(expect.objectContaining({
    shipGalacticCoordinates: expect.objectContaining({ aegis: '5143' }),
    shipNavigationLogs: expect.objectContaining({ aegis: [] }),
    organiserSystems: { 'system-17': '8378' },
    voyage33Movement: {
      id: 'voyage-33-0', coordinate: '1413', revision: 7,
      jumpState: { lastJumpTurn: 2, emergencyJumpUsed: false },
    },
    voyage33MovementAuthority: 'current',
    pursuitEmergencyWindowAuthority: {
      type: 'pursuit-emergency-window', status: 'offered', cycle: 3,
      navigationRevision: 42, groupIds: ['fleet-1'], openedAt: '2026-09-28T12:00:00.000Z',
    },
  }));
  errors[2]?.({ code: 'permission-denied' });
  expect(onGmDiscovery).toHaveBeenLastCalledWith(null);
  onGmDiscovery.mockClear();
  callbacks[2]?.(snapshot(false));
  expect(onGmDiscovery).not.toHaveBeenCalled();
});

// #620 (table parity C1, facilitator side): the facilitator reads each part's last
// pursuit recalculation; a malformed receipt is dropped rather than shown.
it('carries each part\'s pursuit receipt from the GM navigation projection and drops a malformed one', () => {
  const { callbacks } = captureSessionListener();
  const onGmDiscovery = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    onGmDiscovery,
  });
  const cycle = { cause: 'cycle', scoreBefore: 3, scoreAfter: 5, distanceBefore: 1, distanceAfter: 1, cycleRise: 2 };
  callbacks[2]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
    sessionId: 's1', shipGalacticCoordinates: { aegis: '5143' }, shipNavigationLogs: { aegis: [] },
    knownSystems: {}, organiserSites: {}, pursuitDistances: { aegis: 1 },
    pursuitGroups: { 'fleet-1': 5, 'fleet-2': 4 }, shipFleetGroupIds: { aegis: 'fleet-1' }, revision: 8,
    pursuitPartReceipts: { 'fleet-1': cycle, 'fleet-2': { ...cycle, cause: 'rumour' } },
  }) });

  expect(onGmDiscovery.mock.lastCall?.[0]?.pursuitPartReceipts).toEqual({ 'fleet-1': cycle });
});

it('accepts Voyage only from a complete, session-scoped GM navigation projection', () => {
  const { callbacks } = captureSessionListener();
  const onGmDiscovery = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    onGmDiscovery,
  });
  const complete = {
    sessionId: 's1',
    shipGalacticCoordinates: { aegis: '5143' },
    shipNavigationLogs: { aegis: [] },
    knownSystems: { 'system-17': '8378' },
    organiserSites: {},
    pursuitDistances: { aegis: 1 },
    pursuitGroups: { 'fleet-1': 2 },
    shipFleetGroupIds: { aegis: 'fleet-1' },
    revision: 8,
  };
  const snapshot = (data: unknown) => ({
    metadata: { fromCache: false }, exists: () => true, data: () => data,
  });

  callbacks[2]?.(snapshot(complete));
  expect(onGmDiscovery).toHaveBeenLastCalledWith(expect.objectContaining({
    voyage33MovementAuthority: 'current',
  }));
  expect(onGmDiscovery.mock.lastCall?.[0]).not.toHaveProperty('voyage33Movement');

  const movement = {
    id: 'voyage-33-0', coordinate: '1413', revision: 7,
    jumpState: { lastJumpTurn: 2 },
  };
  callbacks[2]?.(snapshot({ ...complete, voyage33Movement: movement }));
  expect(onGmDiscovery).toHaveBeenLastCalledWith(null);
  callbacks[2]?.(snapshot({
    ...complete, voyage33MovementSessionId: 's2', voyage33Movement: movement,
  }));
  expect(onGmDiscovery).toHaveBeenLastCalledWith(null);
  callbacks[2]?.({ metadata: { fromCache: true }, exists: () => true,
    data: () => ({ ...complete, voyage33MovementSessionId: 's1', voyage33Movement: movement }) });
  expect(onGmDiscovery).toHaveBeenLastCalledWith(null);
  callbacks[2]?.(snapshot({ ...complete, voyage33Movement: movement, voyage33MovementSessionId: 's1' }));
  expect(onGmDiscovery).toHaveBeenLastCalledWith(expect.objectContaining({ voyage33Movement: movement }));
  callbacks[2]?.(snapshot({ voyage33MovementSessionId: 's1', voyage33Movement: movement }));
  expect(onGmDiscovery).toHaveBeenLastCalledWith(null);

  // A normal partial GM navigation/knowledge write has no Voyage opinion and
  // therefore must preserve the movement projection already in the store.
  callbacks[2]?.(snapshot({ sessionId: 's1', pursuitEmergencyWindow: null }));
  expect(onGmDiscovery).toHaveBeenLastCalledWith(expect.objectContaining({
    voyage33MovementAuthority: 'omitted',
  }));
});

it('does not let reconnect cache replace an authoritative own-ship discovery or GM navigation projection', () => {
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  const onPlayerDiscovery = vi.fn();
  const onGmDiscovery = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession,
    onPlayerDiscovery,
    onGmDiscovery,
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    sessionSnapshotAuthority: sessionSnapshotAuthorityFor('s1', 'u1'),
  });

  callbacks[0]?.(sessionSnapshot(liveTurnData(2, 'lifted', {
    pursuitGroups: { 'fleet-1': 2, 'fleet-2': 7 },
  }), false));
  callbacks[2]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      groupId: 'fleet-1', shipId: 'aegis', currentCoordinate: '5143',
      knownCoordinates: ['0000', '5143'], knownSystems: { 'system-01': '0000', 'system-02': '5143' },
      pursuitDistance: 1, pursuitValue: 2, navigationLogs: [], revision: 2,
      systemHistory: {
        '5143': {
          coordinate: '5143',
          candidateDiscovery: {
            id: 'arrival-candidate', occurredAt: '2026-09-13T00:00:00.000Z',
            code: 'N', title: 'Ancient Jump Ring', source: 'arrival',
          },
          attempts: [{ id: 'attempt-1', occurredAt: '2026-09-13T00:00:00.000Z' }],
          hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
        },
        '6798': {
          coordinate: '6798',
          candidateDiscovery: {
            id: 'forged-candidate', occurredAt: '2026-09-13T00:00:00.000Z',
            code: 'N', title: 'Ancient Jump Ring', source: 'arrival', chartId: 'A',
          },
          attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
        },
        '4888': {
          coordinate: '4888',
          candidateDiscovery: {
            id: 'bad-time', occurredAt: 'not-a-time',
            code: 'P', title: 'Ancient Space Station', source: 'scout',
          },
          attempts: [], hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
        },
      },
    }),
  });
  callbacks[3]?.({
    metadata: { fromCache: false },
    exists: () => true,
    data: () => ({
      shipGalacticCoordinates: { aegis: '5143' }, shipNavigationLogs: { aegis: [] },
      knownSystems: { 'system-01': '0000', 'system-02': '5143' }, revision: 2,
      pursuitGroups: { 'fleet-1': 2, 'fleet-2': 7 },
      shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-2' },
      candidatePlanCheckpoint: { cycle: 6, planExists: true, checkedAt: '2026-09-22T12:00:00.000Z' },
      systemHistory: {
        aegis: {
          '5143': {
            coordinate: '5143', attempts: [{ id: 'attempt-1', occurredAt: '2026-09-13T00:00:00.000Z' }],
            candidateDiscovery: {
              id: 'arrival-candidate', occurredAt: '2026-09-13T00:00:00.000Z',
              code: 'N', title: 'Ancient Jump Ring', source: 'arrival',
            },
            hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
          },
        },
        dione: {
          '8378': {
            coordinate: '8378', attempts: [{ id: 'attempt-2', occurredAt: '2026-09-13T00:00:00.000Z' }],
            hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
          },
        },
      },
    }),
  });

  callbacks[2]?.({
    metadata: { fromCache: true },
    exists: () => true,
    data: () => ({
      groupId: 'fleet-1', shipId: 'aegis', currentCoordinate: '8378',
      knownCoordinates: ['0000', '8378'], knownSystems: { 'system-01': '0000', 'system-17': '8378' },
      pursuitDistance: 6, navigationLogs: [], revision: 1,
      systemHistory: {
        '8378': {
          coordinate: '8378', attempts: [{ id: 'stale-attempt', occurredAt: '2026-09-13T00:00:00.000Z' }],
          hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
        },
      },
    }),
  });
  callbacks[3]?.({
    metadata: { fromCache: true },
    exists: () => true,
    data: () => ({
      shipGalacticCoordinates: { aegis: '8378' }, shipNavigationLogs: { aegis: [] },
      knownSystems: { 'system-01': '0000', 'system-17': '8378' }, revision: 1,
      candidatePlanCheckpoint: { cycle: 6, planExists: true, checkedAt: '2026-09-22T12:00:00.000Z' },
      systemHistory: {
        aegis: {
          '8378': {
            coordinate: '8378', attempts: [{ id: 'stale-attempt', occurredAt: '2026-09-13T00:00:00.000Z' }],
            hazards: [], rewards: [], clearedThreats: [], candidateProgress: [],
          },
        },
      },
    }),
  });

  expect(onSession).toHaveBeenCalledTimes(1);
  expect(onSession.mock.lastCall?.[0]).not.toHaveProperty('pursuitGroups');
  expect(onPlayerDiscovery).toHaveBeenCalledTimes(1);
  expect(onPlayerDiscovery).toHaveBeenLastCalledWith(expect.objectContaining({
    currentCoordinate: '5143', knownCoordinates: ['0000', '5143'], pursuitValue: 2,
  }));
  expect(onPlayerDiscovery.mock.lastCall?.[0]).not.toHaveProperty('pursuitGroups');
  const ownProjection = onPlayerDiscovery.mock.lastCall?.[0] as { systemHistory?: Record<string, { attempts: readonly { id: string }[]; candidateDiscovery?: { code: string } }> };
  expect(ownProjection.systemHistory?.['5143']?.attempts[0]?.id).toBe('attempt-1');
  expect(ownProjection.systemHistory?.['5143']?.candidateDiscovery?.code).toBe('N');
  expect(ownProjection.systemHistory).not.toHaveProperty('6798');
  expect(ownProjection.systemHistory).not.toHaveProperty('4888');
  expect(onGmDiscovery).toHaveBeenCalledTimes(2);
  expect(onGmDiscovery.mock.calls[0]?.[0]).toMatchObject({
    shipGalacticCoordinates: expect.objectContaining({ aegis: '5143' }),
    pursuitGroups: { 'fleet-1': 2, 'fleet-2': 7 },
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-2' },
    candidatePlanCheckpoint: { cycle: 6, planExists: true },
  });
  expect(onGmDiscovery).toHaveBeenLastCalledWith(null);
  const gmProjection = onGmDiscovery.mock.calls[0]?.[0] as { organiserSystemHistory?: Record<string, Record<string, { attempts: readonly { id: string }[]; candidateDiscovery?: { code: string } }>> };
  expect(gmProjection.organiserSystemHistory?.aegis?.['5143']?.attempts[0]?.id).toBe('attempt-1');
  expect(gmProjection.organiserSystemHistory?.aegis?.['5143']?.candidateDiscovery?.code).toBe('N');
  expect(gmProjection.organiserSystemHistory?.dione?.['8378']?.attempts[0]?.id).toBe('attempt-2');
  expect(onGmDiscovery).toHaveBeenCalledTimes(2);
  expect(onGmDiscovery).toHaveBeenLastCalledWith(null);
});

it('redacts cached candidate names, accepts only the exact code/title schema, and clears on read denial', () => {
  const { callbacks, errors } = captureSessionListener();
  const onPlayerDiscovery = vi.fn();
  subscribeSessionState('candidate-cache', 'candidate-reader', {
    onSession: vi.fn(), onPlayer: vi.fn(), onPlayerDiscovery,
    onGmDiscovery: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    sessionSnapshotAuthority: sessionSnapshotAuthorityFor('candidate-cache', 'candidate-reader'),
  });
  const projection = {
    groupId: 'fleet-1', shipId: 'aegis', currentCoordinate: '0000',
    knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' },
    pursuitDistance: 0, navigationLogs: [], revision: 3,
    candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }],
  };
  callbacks[2]?.({ metadata: { fromCache: true }, exists: () => true, data: () => projection });
  expect(onPlayerDiscovery).toHaveBeenLastCalledWith(expect.objectContaining({ candidateReveals: [] }));

  callbacks[2]?.({ metadata: { fromCache: false }, exists: () => true, data: () => projection });
  expect(onPlayerDiscovery).toHaveBeenLastCalledWith(expect.objectContaining({
    candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }],
  }));

  callbacks[2]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
    ...projection,
    candidateReveals: [{ code: 'O', title: 'Deep Nebula', accruedBonus: 3 }],
  }) });
  expect(onPlayerDiscovery).toHaveBeenLastCalledWith(null);
  errors[2]?.({ code: 'permission-denied' });
  expect(onPlayerDiscovery).toHaveBeenLastCalledWith(null);
});

// #655 S2: the reader's own projected pursuit site rule reaches the tracker; an
// unknown value is dropped rather than shown.
it('hydrates only a known pursuit site rule from the private member discovery projection', () => {
  const { callbacks } = captureSessionListener();
  const onPlayerDiscovery = vi.fn();
  const stop = subscribeSessionState('site-rule', 'site-reader', {
    onSession: vi.fn(), onPlayer: vi.fn(), onPlayerDiscovery,
    onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });
  const projection = { groupId: 'fleet-1', shipId: 'aegis', revision: 3, currentCoordinate: '1096',
    fleetGroupVesselIds: ['aegis'], knownCoordinates: ['0000', '1096'], knownSystems: {}, navigationLogs: [],
    pursuitValue: 6 };
  const publish = (data: unknown) => callbacks[2]?.({ metadata: { fromCache: false }, exists: () => true, data: () => data });
  for (const pursuitSiteRule of ['holds', 'no-reduction'] as const) {
    publish({ ...projection, pursuitSiteRule });
    expect(onPlayerDiscovery).toHaveBeenLastCalledWith(expect.objectContaining({ pursuitSiteRule }));
  }
  for (const pursuitSiteRule of ['frozen', 1, null]) {
    publish({ ...projection, pursuitSiteRule });
    expect(onPlayerDiscovery).toHaveBeenLastCalledWith(expect.objectContaining({ pursuitValue: 6 }));
    expect(onPlayerDiscovery.mock.lastCall?.[0]).not.toHaveProperty('pursuitSiteRule');
  }
  stop();
});

// #665: a caught ship's own emergency destinations reach its crew, and every caught ship's
// reach the facilitator; a malformed entry is dropped rather than shown.
it('hydrates the reader\'s own emergency destinations and drops malformed entries (#665)', () => {
  const { callbacks } = captureSessionListener();
  const onPlayerDiscovery = vi.fn();
  const stop = subscribeSessionState('emergency-member', 'emergency-reader', {
    onSession: vi.fn(), onPlayer: vi.fn(), onPlayerDiscovery,
    onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });
  callbacks[2]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
    groupId: 'fleet-1', shipId: 'shepherd', revision: 3, currentCoordinate: '0000',
    fleetGroupVesselIds: ['aegis', 'shepherd'], knownCoordinates: ['0000'], knownSystems: {}, navigationLogs: [],
    pursuitValue: 9, emergencyJumpDestinations: [
      { coordinate: '1836', pursuitValue: 3 }, { coordinate: '9999', pursuitValue: 3 },
      { coordinate: '5143', pursuitValue: 11 }, { coordinate: '1413', pursuitValue: 9, extra: true },
    ],
  }) });
  expect(onPlayerDiscovery.mock.lastCall?.[0]?.emergencyJumpDestinations).toEqual([{ coordinate: '1836', pursuitValue: 3 }]);
  stop();
});

it('carries each caught ship\'s emergency destinations from the GM navigation projection (#665)', () => {
  const { callbacks } = captureSessionListener();
  const onGmDiscovery = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    onGmDiscovery,
  });
  callbacks[2]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({
    sessionId: 's1', shipGalacticCoordinates: { aegis: '5143', shepherd: '0000' }, shipNavigationLogs: { aegis: [] },
    knownSystems: {}, organiserSites: {}, pursuitDistances: { aegis: 1, shepherd: 0 },
    pursuitGroups: { 'fleet-1': 9 }, shipFleetGroupIds: { aegis: 'fleet-1', shepherd: 'fleet-1' }, revision: 8,
    pursuitEmergencyDestinations: {
      shepherd: [{ coordinate: '1836', pursuitValue: 3 }, { coordinate: 'nope', pursuitValue: 3 }],
      'not-a-ship': [{ coordinate: '1836', pursuitValue: 3 }],
    },
  }) });
  expect(onGmDiscovery.mock.lastCall?.[0]?.pursuitEmergencyDestinations).toEqual({
    shepherd: [{ coordinate: '1836', pursuitValue: 3 }],
  });
});

it('hydrates only a valid local mission craft allowlist from the private member discovery projection', () => {
  const { callbacks } = captureSessionListener();
  const onPlayerDiscovery = vi.fn();
  const stop = subscribeSessionState('local-mission-craft', 'local-reader', {
    onSession: vi.fn(), onPlayer: vi.fn(), onPlayerDiscovery,
    onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });
  const projection = { groupId: 'fleet-1', shipId: 'aegis', revision: 3,
    fleetGroupVesselIds: ['aegis'], knownCoordinates: ['0000'], knownSystems: {}, navigationLogs: [],
    missionCommittedCraftIds: ['starlight'], missionCraftCommitments: { foreign: { missionId: 'private-mission' } } };
  const publish = (data: unknown) => callbacks[2]?.({ metadata: { fromCache: false }, exists: () => true, data: () => data });
  publish(projection);
  expect(onPlayerDiscovery).toHaveBeenLastCalledWith(expect.objectContaining({ missionCommittedCraftIds: ['starlight'] }));
  expect(onPlayerDiscovery.mock.lastCall?.[0]).not.toHaveProperty('missionCraftCommitments');
  for (const missionCommittedCraftIds of [['starlight','starlight'], ['bad/path'], [3], 'starlight']) {
    publish({ ...projection, missionCommittedCraftIds });
    expect(onPlayerDiscovery).toHaveBeenLastCalledWith(null);
  }
  stop();
});

it('clears the GM navigation projection when its protected listener loses permission', () => {
  const { errors } = captureSessionListener();
  const onGmDiscovery = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onGmDiscovery, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });

  errors[2]?.({ code: 'permission-denied' });

  expect(onGmDiscovery).toHaveBeenCalledWith(null);
});

it('does not let cached identity projections overwrite accepted server authority', () => {
  const { callbacks } = captureSessionListener();
  const onPlayer = vi.fn();
  const onKicked = vi.fn();
  const onSeats = vi.fn();
  const onPrivateLoyalty = vi.fn();
  const onSetupReceipt = vi.fn();
  const onError = vi.fn();
  subscribeSessionState('projection-race', 'projection-player', {
    onSession: vi.fn(),
    onPlayer,
    onKicked,
    onSeats,
    onPrivateLoyalty,
    onSetupReceipt,
    onError,
    sessionSnapshotAuthority: sessionSnapshotAuthorityFor('projection-race', 'projection-player'),
  });

  callbacks[0]?.(sessionSnapshot({
    ...liveTurnData(2, 'lifted'),
    updatedAt: '2026-09-11T12:00:00.000Z',
  }, false));
  callbacks[1]?.({
    metadata: { fromCache: true },
    exists: () => true,
    get: (field: string) => field === 'connected' ? true : undefined,
    data: () => ({ role: 'gm' }),
  });
  callbacks[2]?.({ metadata: { fromCache: true }, docs: [] });
  callbacks[3]?.({
    metadata: { fromCache: true },
    exists: () => true,
    get: () => ({ kind: 'fleet-loyalist', suspicion: 5 }),
  });
  callbacks[4]?.({ metadata: { fromCache: true }, docs: [] });

  expect(onPlayer).not.toHaveBeenCalled();
  expect(onKicked).not.toHaveBeenCalled();
  expect(onSeats).not.toHaveBeenCalled();
  expect(onPrivateLoyalty).not.toHaveBeenCalled();
  expect(onSetupReceipt).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
});

it('drops delayed cached secondary query snapshots after a server snapshot', async () => {
  useSessionStore.setState({
    me: {
      uid: 'secondary-player', sessionId: 'secondary-race', displayName: 'Player',
      role: 'player', seatId: null, fleetGroupId: 'fleet-1', joinedAt: '',
    },
    gmInstance: null,
  });
  const callbacks: Array<(snapshot: unknown) => void> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callback?: unknown) => {
    callbacks.push((typeof optionsOrCallback === 'function' ? optionsOrCallback : callback) as
      (snapshot: unknown) => void);
    return vi.fn();
  }) as never);
  const onInstances = vi.fn();
  const onPlayers = vi.fn();
  const onEvents = vi.fn();
  const onDraws = vi.fn();
  mockGmInstanceProjection([]);
  const stopInstances = subscribeGmInstances('secondary-race', onInstances, vi.fn());
  const stopPlayers = subscribeConnectedPlayers('secondary-race', onPlayers);
  subscribeSessionEvents('secondary-race', onEvents);
  const stopDraws = subscribeDamageDraws('secondary-race', onDraws);

  callbacks.forEach((callback) => {
    callback({ metadata: { fromCache: false }, docs: [] });
    callback({ metadata: { fromCache: true }, docs: [] });
  });

  await vi.waitFor(() => expect(onInstances).toHaveBeenCalled());

  expect(onInstances).toHaveBeenCalledTimes(1);
  expect(onPlayers).toHaveBeenCalledTimes(2);
  expect(onEvents).toHaveBeenCalledTimes(2);
  expect(onDraws).toHaveBeenCalledTimes(2);
  stopDraws();
  stopPlayers();
  stopInstances();
  useSessionStore.getState().reset();
});

it('shares accepted session authority with secondary queries before their first server callback', () => {
  const sessionId = 'secondary-authority';
  const uid = 'secondary-player';
  expect(acceptCallableSessionAuthority(sessionFrom(sessionId, liveTurnData(1, 'restricted', {
    updatedAt: '2026-09-11T12:00:00.000Z',
  })), uid)).toBe(true);
  useSessionStore.setState({
    me: {
      uid, sessionId, displayName: 'Player', role: 'player', seatId: null, joinedAt: '',
    },
  });

  const callbacks: Array<(snapshot: unknown) => void> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callback?: unknown) => {
    callbacks.push((typeof optionsOrCallback === 'function' ? optionsOrCallback : callback) as
      (snapshot: unknown) => void);
    return vi.fn();
  }) as never);
  const onPlayers = vi.fn();
  const stopPlayers = subscribeConnectedPlayers(sessionId, onPlayers, vi.fn());
  callbacks[0]?.({ metadata: { fromCache: true }, docs: [] });

  expect(onPlayers).toHaveBeenCalledWith([]);
  stopPlayers();
  useSessionStore.getState().reset();
});

it('withholds a cached member group roster until the current session reauthorizes it', () => {
  const sessionId = 'persisted-group-cache';
  const uid = 'persisted-group-player';
  useSessionStore.setState({
    sessionSnapshotFreshness: 'cache',
    persistedSessionSnapshot: true,
    me: {
      uid, sessionId, displayName: 'Player', role: 'player', seatId: null,
      fleetGroupId: 'old-group', joinedAt: '',
    },
    gmInstance: null,
  });

  let onSnapshotCallback: ((snapshot: unknown) => void) | undefined;
  let onSnapshotError: ((error: unknown) => void) | undefined;
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callbackOrError?: unknown, error?: unknown) => {
    const hasOptions = typeof optionsOrCallback !== 'function';
    onSnapshotCallback = (hasOptions ? callbackOrError : optionsOrCallback) as
      ((snapshot: unknown) => void) | undefined;
    onSnapshotError = (hasOptions ? error : callbackOrError) as ((error: unknown) => void) | undefined;
    return vi.fn();
  }) as never);

  const onPlayers = vi.fn();
  const onError = vi.fn();
  const stop = subscribeConnectedPlayers(sessionId, onPlayers, onError);

  const cachedOldGroup = [{
    id: 'former-crewmate',
    data: () => ({ role: 'player', displayName: 'Former crewmate', fleetGroupId: 'old-group' }),
  }];
  onSnapshotCallback?.({ metadata: { fromCache: true }, docs: cachedOldGroup });

  expect(onPlayers.mock.calls).toEqual([[[]]]);

  onSnapshotError?.({ code: 'permission-denied' });
  onSnapshotCallback?.({ metadata: { fromCache: false }, docs: cachedOldGroup });

  expect(onPlayers.mock.calls).toEqual([[[]], [[]]]);
  expect(onError).toHaveBeenCalledTimes(1);
  stop();
  useSessionStore.getState().reset();
});

it('keeps the shown roster when the same viewer reopens the listener, until its server snapshot replaces it (#461)', () => {
  // Every accepted resume reopens the roster listener (a new connection
  // generation). The viewer's group and role are unchanged, so the last
  // server roster stays on screen instead of flashing empty.
  const sessionId = 'roster-reopen';
  useSessionStore.setState({
    me: { uid: 'reopen-viewer', sessionId, displayName: 'Player', role: 'player', seatId: null, fleetGroupId: 'fleet-1', joinedAt: '' },
    gmInstance: null,
  });
  const listeners: Array<{ next: (snapshot: unknown) => void; fail: (error: unknown) => void }> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, _options: unknown, next: unknown, fail: unknown) => {
    listeners.push({ next: next as (snapshot: unknown) => void, fail: fail as (error: unknown) => void });
    return vi.fn();
  }) as never);
  const crew = (...ids: string[]) => ids.map((id) => ({ id, data: () => ({ role: 'player', displayName: id, fleetGroupId: 'fleet-1' }) }));
  const shown = (onPlayers: ReturnType<typeof vi.fn>) => onPlayers.mock.calls.map(([players]) =>
    (players as readonly { uid: string }[]).map(({ uid }) => uid));

  const first = vi.fn();
  const stopFirst = subscribeConnectedPlayers(sessionId, first);
  listeners.at(-1)!.next({ metadata: { fromCache: false }, docs: crew('ana', 'ben') });
  stopFirst();

  const reopened = vi.fn();
  const stopReopened = subscribeConnectedPlayers(sessionId, reopened);
  expect(shown(reopened)).toEqual([['ana', 'ben']]);
  listeners.at(-1)!.next({ metadata: { fromCache: false }, docs: crew('ana', 'ben', 'cy') });
  expect(shown(reopened)).toEqual([['ana', 'ben'], ['ana', 'ben', 'cy']]);

  // A denied listener still clears, and its roster is not offered to the next one.
  listeners.at(-1)!.fail({ code: 'permission-denied' });
  stopReopened();
  const afterDenial = vi.fn();
  const stopAfterDenial = subscribeConnectedPlayers(sessionId, afterDenial);
  expect(shown(afterDenial)).toEqual([[]]);
  stopAfterDenial();

  // Another group never sees the previous group's roster.
  listeners.length = 0;
  const regrouped = vi.fn();
  const stopSeed = subscribeConnectedPlayers(sessionId, vi.fn());
  listeners.at(-1)!.next({ metadata: { fromCache: false }, docs: crew('ana', 'ben') });
  stopSeed();
  useSessionStore.setState({ me: { ...useSessionStore.getState().me!, fleetGroupId: 'fleet-2' } });
  const stopRegrouped = subscribeConnectedPlayers(sessionId, regrouped);
  expect(shown(regrouped)).toEqual([[]]);
  stopRegrouped();
  useSessionStore.getState().reset();
});

it('publishes an unchanged connected-player roster after metadata-only server confirmation', () => {
  const sessionId = 'connected-player-metadata-reconnect';
  const uid = 'connected-player-viewer';
  useSessionStore.setState({
    me: {
      uid, sessionId, displayName: 'Player', role: 'player', seatId: null,
      fleetGroupId: 'current-group', joinedAt: '',
    },
    gmInstance: null,
  });
  expect(acceptCallableSessionAuthority(sessionFrom(sessionId, {
    ...sessionData(8), updatedAt: '2026-09-23T12:00:00.000Z',
  }), uid)).toBe(true);

  let listenerOptions: unknown;
  let onSnapshotCallback: ((snapshot: unknown) => void) | undefined;
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callbackOrError?: unknown) => {
    listenerOptions = typeof optionsOrCallback === 'function' ? undefined : optionsOrCallback;
    onSnapshotCallback = (typeof optionsOrCallback === 'function' ? optionsOrCallback : callbackOrError) as
      ((snapshot: unknown) => void) | undefined;
    return vi.fn();
  }) as never);

  const onPlayers = vi.fn();
  const stopPlayers = subscribeConnectedPlayers(sessionId, onPlayers);
  const unchangedCurrentGroup = [{
    id: 'current-crewmate',
    data: () => ({ role: 'player', displayName: 'Current crewmate', fleetGroupId: 'current-group' }),
  }];
  onSnapshotCallback?.({ metadata: { fromCache: true }, docs: unchangedCurrentGroup });

  expect(listenerOptions).toEqual({ includeMetadataChanges: true });
  expect(onPlayers.mock.calls).toEqual([[[]]]);

  onSnapshotCallback?.({ metadata: { fromCache: false }, docs: unchangedCurrentGroup });
  expect(onPlayers).toHaveBeenLastCalledWith([
    expect.objectContaining({ uid: 'current-crewmate', displayName: 'Current crewmate' }),
  ]);
  stopPlayers();
  useSessionStore.getState().reset();
});

it.each([
  {
    label: 'role', initialRole: 'gm' as const, nextRole: 'player' as const,
    initialGroupId: 'fleet-1', nextGroupId: 'fleet-1',
  },
  {
    label: 'group', initialRole: 'player' as const, nextRole: 'player' as const,
    initialGroupId: 'old-group', nextGroupId: 'new-group',
  },
])('clears and ignores an old server roster after the viewer changes $label', ({
  label, initialRole, nextRole, initialGroupId, nextGroupId,
}) => {
  const sessionId = `connected-roster-${label}-change`;
  const uid = 'connected-roster-viewer';
  const viewer = {
    uid, sessionId, displayName: 'Viewer', role: initialRole, seatId: null,
    fleetGroupId: initialGroupId, joinedAt: '',
  } as const;
  const gmInstance = initialRole === 'gm' ? {
    id: 'current-gm-instance', sessionId, uid, name: 'Facilitator',
    deviceLabel: 'current device', claimedAt: '',
  } : null;
  useSessionStore.setState({
    session: sessionFrom(sessionId, sessionData(8)),
    me: viewer,
    gmInstance,
  });

  let onSnapshotCallback: ((snapshot: unknown) => void) | undefined;
  const unsubscribe = vi.fn();
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callbackOrError?: unknown) => {
    onSnapshotCallback = (typeof optionsOrCallback === 'function' ? optionsOrCallback : callbackOrError) as
      ((snapshot: unknown) => void) | undefined;
    return unsubscribe;
  }) as never);

  const onPlayers = vi.fn();
  const onError = vi.fn();
  const stop = subscribeConnectedPlayers(sessionId, onPlayers, onError);
  const oldRoster = [{ id: 'old-roster-player', data: () => ({
    role: 'player', displayName: 'Old roster', fleetGroupId: initialGroupId,
  }) }];
  onSnapshotCallback?.({ metadata: { fromCache: false }, docs: oldRoster });
  expect(onPlayers).toHaveBeenLastCalledWith([
    expect.objectContaining({ uid: 'old-roster-player', displayName: 'Old roster' }),
  ]);

  useSessionStore.getState().setMe({ ...viewer, role: nextRole, fleetGroupId: nextGroupId });
  expect(onPlayers).toHaveBeenLastCalledWith([]);
  expect(unsubscribe).toHaveBeenCalledTimes(1);

  onSnapshotCallback?.({ metadata: { fromCache: false }, docs: oldRoster });
  expect(onPlayers).toHaveBeenLastCalledWith([]);
  expect(onPlayers).toHaveBeenCalledTimes(3);
  expect(onError).not.toHaveBeenCalled();

  stop();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  useSessionStore.getState().reset();
});

it('queries a member roster by its server-owned group and clears stale data on revocation', () => {
  useSessionStore.setState({
    me: {
      uid: 'grouped-player', sessionId: 'grouped-session', displayName: 'Player',
      role: 'player', seatId: null, fleetGroupId: 'fleet-2', joinedAt: '',
    },
    // A stale local GM instance must not widen a demoted player's query.
    gmInstance: {
      id: 'stale-gm', sessionId: 'grouped-session', uid: 'grouped-player', name: 'Old GM',
      deviceLabel: 'old device', claimedAt: '',
    },
  });
  let onSnapshotCallback: ((snapshot: unknown) => void) | undefined;
  let onSnapshotError: (() => void) | undefined;
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callbackOrError?: unknown, error?: unknown) => {
    const hasOptions = typeof optionsOrCallback !== 'function';
    onSnapshotCallback = (hasOptions ? callbackOrError : optionsOrCallback) as
      ((snapshot: unknown) => void) | undefined;
    onSnapshotError = (hasOptions ? error : callbackOrError) as (() => void) | undefined;
    return vi.fn();
  }) as never);

  const onPlayers = vi.fn();
  const onError = vi.fn();
  const stopPlayers = subscribeConnectedPlayers('grouped-session', onPlayers, onError);

  expect(vi.mocked(where)).toHaveBeenCalledWith('connected', '==', true);
  expect(vi.mocked(where)).toHaveBeenCalledWith('fleetGroupId', '==', 'fleet-2');
  onSnapshotCallback?.({
    metadata: { fromCache: false },
    docs: [{ id: 'grouped-player', data: () => ({
      role: 'player', connected: true, connectionGeneration: 4,
    }) }],
  });
  expect(onPlayers).toHaveBeenLastCalledWith([
    expect.objectContaining({ uid: 'grouped-player', connectionGeneration: 4 }),
  ]);

  onSnapshotError?.();
  expect(onPlayers).toHaveBeenLastCalledWith([]);
  expect(onError).toHaveBeenCalledTimes(1);
  stopPlayers();
  useSessionStore.getState().reset();
});

it('publishes an unchanged GM roster when reconnect changes only snapshot metadata', () => {
  const callbacks: Array<(snapshot: unknown) => void> = [];
  let listenerOptions: unknown;
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, options: unknown, callback: unknown) => {
    listenerOptions = options;
    callbacks.push(callback as (snapshot: unknown) => void);
    return vi.fn();
  }) as never);

  const onPlayers = vi.fn();
  subscribeSessionPlayers('gm-roster-reconnect', onPlayers, vi.fn());

  expect(listenerOptions).toEqual({ includeMetadataChanges: true });
  expect(onPlayers).toHaveBeenLastCalledWith([]);
  const unchangedDocs = [
    { id: 'cached-player', data: () => ({ role: 'player', displayName: 'Cached' }) },
    { id: 'current-player', data: () => ({ role: 'player', displayName: 'Current' }) },
  ];
  callbacks[0]?.({
    metadata: { fromCache: true },
    docs: unchangedDocs,
  });
  expect(onPlayers).toHaveBeenLastCalledWith([]);

  callbacks[0]?.({
    metadata: { fromCache: false },
    docs: unchangedDocs,
  });
  expect(onPlayers).toHaveBeenLastCalledWith([
    expect.objectContaining({ uid: 'cached-player', displayName: 'Cached' }),
    expect.objectContaining({ uid: 'current-player', displayName: 'Current' }),
  ]);

  callbacks[0]?.({
    metadata: { fromCache: false },
    docs: [{ id: 'current-player', data: () => ({ role: 'player', displayName: 'Current' }) }],
  });
  callbacks[0]?.({
    metadata: { fromCache: true },
    docs: [{ id: 'cached-player', data: () => ({ role: 'player', displayName: 'Cached' }) }],
  });
  expect(onPlayers).toHaveBeenLastCalledWith([
    expect.objectContaining({ uid: 'current-player', displayName: 'Current' }),
  ]);
});

// 0.6.4 (#596 X2): the facilitator's roster marks a record that carries a kick, as the server reads one (any stored
// kickedAt that is not null), so the replacement panel can leave it out.
it('marks a kicked record on the GM roster, and only that one', () => {
  const callbacks: Array<(snapshot: unknown) => void> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, _options: unknown, callback: unknown) => {
    callbacks.push(callback as (snapshot: unknown) => void);
    return vi.fn();
  }) as never);
  const onPlayers = vi.fn();
  subscribeSessionPlayers('kicked-records', onPlayers, vi.fn());
  callbacks[0]?.({
    metadata: { fromCache: false },
    docs: [
      { id: 'kicked', data: () => ({ role: 'player', displayName: 'Kicked', connected: false,
        kickedAt: { seconds: 1, nanoseconds: 0 } }) },
      { id: 'cleared', data: () => ({ role: 'player', displayName: 'Cleared', kickedAt: null }) },
      { id: 'present', data: () => ({ role: 'player', displayName: 'Present', connected: true }) },
    ],
  });
  const [kicked, cleared, present] = onPlayers.mock.lastCall?.[0] as Record<string, unknown>[];
  expect(kicked).toMatchObject({ uid: 'kicked', kicked: true });
  expect(cleared).not.toHaveProperty('kicked');
  expect(present).not.toHaveProperty('kicked');
});

// #620: an escape record the console cannot read is not dropped silently from the
// facilitator's roster: it is marked, so the facilitator can repair it.
it('marks a stored escape record that no longer reads on the GM roster, and only that one', () => {
  const callbacks: Array<(snapshot: unknown) => void> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, _options: unknown, callback: unknown) => {
    callbacks.push(callback as (snapshot: unknown) => void);
    return vi.fn();
  }) as never);
  const onPlayers = vi.fn();
  subscribeSessionPlayers('escape-records', onPlayers, vi.fn());
  callbacks[0]?.({
    metadata: { fromCache: false },
    docs: [
      { id: 'malformed', data: () => ({ role: 'player', displayName: 'Malformed',
        escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'riot-9', revision: 'two' } }) },
      { id: 'readable', data: () => ({ role: 'player', displayName: 'Readable',
        escapeState: { status: 'pending', shipId: 'dione', destructionEventId: 'riot-9', revision: 1 } }) },
      { id: 'cleared', data: () => ({ role: 'player', displayName: 'Cleared', escapeState: null }) },
    ],
  });
  const [malformed, readable, cleared] = onPlayers.mock.lastCall?.[0] as Record<string, unknown>[];
  expect(malformed).toMatchObject({ uid: 'malformed', escapeStateMalformed: true });
  expect(malformed).not.toHaveProperty('escapeState');
  expect(readable).toMatchObject({ uid: 'readable', escapeState: { status: 'pending', shipId: 'dione' } });
  expect(readable).not.toHaveProperty('escapeStateMalformed');
  expect(cleared).not.toHaveProperty('escapeStateMalformed');
});

// #596 (0.6.2, deploy window): Functions deploy before Hosting, so a GM tab built at 0.6.1 reads player records
// that carry the server's Leave marker. Its roster reads such a record as it reads any departed player, and
// drops nobody. Regression pin: the roster takes only the fields it knows.
it('reads a departed player whose record carries the Leave marker on the GM roster (deploy-window pin)', () => {
  const callbacks: Array<(snapshot: unknown) => void> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, _options: unknown, callback: unknown) => {
    callbacks.push(callback as (snapshot: unknown) => void);
    return vi.fn();
  }) as never);
  const onPlayers = vi.fn();
  subscribeSessionPlayers('leave-marker', onPlayers, vi.fn());
  callbacks[0]?.({
    metadata: { fromCache: false },
    docs: [
      { id: 'left', data: () => ({ role: 'player', displayName: 'Left', connected: false,
        connectionGeneration: 2, leftSessionGeneration: 2, assignedRoleId: null, seatId: null }) },
      { id: 'here', data: () => ({ role: 'player', displayName: 'Here', connected: true, connectionGeneration: 1 }) },
    ],
  });
  const roster = onPlayers.mock.lastCall?.[0] as Record<string, unknown>[];
  expect(roster.map(({ uid }) => uid)).toEqual(['left', 'here']);
  expect(roster[0]).toMatchObject({ uid: 'left', displayName: 'Left', connected: false, role: 'player' });
  expect(roster[0]).not.toHaveProperty('leftSessionGeneration');
});

// Review 8 N1/N2 (#620): the roster reads escape records with the server's own
// parser, and carries the facilitator's last repair of one.
it('flags exactly the escape records the server refuses and carries the last repair', () => {
  const callbacks: Array<(snapshot: unknown) => void> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, _options: unknown, callback: unknown) => {
    callbacks.push(callback as (snapshot: unknown) => void);
    return vi.fn();
  }) as never);
  const onPlayers = vi.fn();
  subscribeSessionPlayers('escape-parity', onPlayers, vi.fn());
  const fled = { status: 'fled', shipId: 'dione', destructionEventId: 'riot-9', revision: 2 };
  const repair = { requestId: 'repair-1', outcome: 'restored', shipId: 'dione', replaced: '{"status":"fled"}',
    actorUid: 'gm-1', cycle: 3, recordedAt: '2026-12-03T14:00:00.000Z' };
  callbacks[0]?.({
    metadata: { fromCache: false },
    docs: [
      { id: 'null-flee', data: () => ({ role: 'player', displayName: 'Null flee',
        escapeState: { ...fled, fleeRequestId: null } }) },
      { id: 'named-ship', data: () => ({ role: 'player', displayName: 'Named ship',
        escapeState: { status: 'pending', shipId: 'quellon', revision: 'two' } }) },
      { id: 'repaired', data: () => ({ role: 'player', displayName: 'Repaired', escapeState: fled, escapeRepair: repair }) },
      { id: 'bad-repair', data: () => ({ role: 'player', displayName: 'Bad repair', escapeRepair: { outcome: 'restored' } }) },
    ],
  });
  const [nullFlee, namedShip, repaired, badRepair] = onPlayers.mock.lastCall?.[0] as Record<string, unknown>[];
  expect(nullFlee).toMatchObject({ escapeStateMalformed: true });
  expect(nullFlee).not.toHaveProperty('escapeState');
  // The repair's preview needs the ship an unreadable record still names.
  expect(namedShip).toMatchObject({ escapeStateMalformed: true, escapeStateMalformedShipId: 'quellon' });
  expect(repaired).toMatchObject({ escapeState: fled, escapeRepair: repair });
  expect(badRepair).not.toHaveProperty('escapeRepair');
});

it('keeps pending re-role history but strips every stale active authority pointer', () => {
  const callbacks: Array<(snapshot: unknown) => void> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, _options: unknown, callback: unknown) => {
    callbacks.push(callback as (snapshot: unknown) => void);
    return vi.fn();
  }) as never);
  const onPlayers = vi.fn();
  subscribeSessionPlayers('pending-projection', onPlayers, vi.fn());
  callbacks[0]?.({
    metadata: { fromCache: false },
    docs: [{ id: 'former-captain', data: () => ({
      role: 'player', displayName: 'Former Captain', connected: true,
      assignedRoleId: 'shepherd-captain', replacementRoleId: 'wolf-commander',
      replacementStatus: 'awaiting-re-role', seatId: 'shepherd-captain',
      activeConsoleRoleId: 'shepherd-captain',
      lastSeenAt: new FirestoreTimestamp(Date.parse('2026-09-28T22:00:00.000Z') / 1_000, 0),
      joinedAt: '2026-09-28T20:00:00.000Z',
    }) }],
  });
  expect(onPlayers).toHaveBeenLastCalledWith([expect.objectContaining({
    uid: 'former-captain', assignedRoleId: 'shepherd-captain',
    replacementStatus: 'awaiting-re-role', seatId: null, replacementRoleId: null,
    activeConsoleRoleId: null, lastSeenAt: '2026-09-28T22:00:00.000Z', lastSeenAtValid: true,
  })]);
});

it.each([
  ['an invalid object', { seconds: 1_800_000_000 }],
  ['an invalid string', 'recently'],
  ['a valid ISO string stored with the wrong type', '2026-09-28T22:00:00.000Z'],
])('marks present GM presence %s invalid instead of treating it as legacy', (_label, lastSeenAt) => {
  const callbacks: Array<(snapshot: unknown) => void> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, _options: unknown, callback: unknown) => {
    callbacks.push(callback as (snapshot: unknown) => void);
    return vi.fn();
  }) as never);
  const onPlayers = vi.fn();
  subscribeSessionPlayers('gm-presence-invalid', onPlayers, vi.fn());
  callbacks[0]?.({
    metadata: { fromCache: false },
    docs: [{ id: 'invalid-player', data: () => ({
      role: 'player', displayName: 'Invalid Player', connected: true, lastSeenAt,
    }) }],
  });

  const projected = onPlayers.mock.calls.at(-1)?.[0]?.[0];
  expect(projected).toEqual(expect.objectContaining({
    uid: 'invalid-player', connected: true, lastSeenAtValid: false,
  }));
  expect(projected).not.toHaveProperty('lastSeenAt');
});

it('keeps a truly absent GM presence timestamp eligible for legacy compatibility', () => {
  const callbacks: Array<(snapshot: unknown) => void> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, _options: unknown, callback: unknown) => {
    callbacks.push(callback as (snapshot: unknown) => void);
    return vi.fn();
  }) as never);
  const onPlayers = vi.fn();
  subscribeSessionPlayers('gm-presence-legacy', onPlayers, vi.fn());
  callbacks[0]?.({
    metadata: { fromCache: false },
    docs: [{ id: 'legacy-player', data: () => ({
      role: 'player', displayName: 'Legacy Player', connected: true,
    }) }],
  });

  const projected = onPlayers.mock.calls.at(-1)?.[0]?.[0];
  expect(projected).toEqual(expect.objectContaining({ uid: 'legacy-player', connected: true }));
  expect(projected).not.toHaveProperty('lastSeenAt');
  expect(projected).not.toHaveProperty('lastSeenAtValid');
});

it('fails closed after GM roster revocation or unsubscribe', () => {
  const callbacks: Array<(snapshot: unknown) => void> = [];
  const errors: Array<(error: unknown) => void> = [];
  const unsubscribers: Array<ReturnType<typeof vi.fn>> = [];
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, _options: unknown, callback: unknown, error?: unknown) => {
    callbacks.push(callback as (snapshot: unknown) => void);
    errors.push(error as (error: unknown) => void);
    const unsubscribe = vi.fn();
    unsubscribers.push(unsubscribe);
    return unsubscribe;
  }) as never);

  let injectLateCallbackOnClear = false;
  const onPlayers = vi.fn((players: readonly unknown[]) => {
    if (injectLateCallbackOnClear && players.length === 0) {
      injectLateCallbackOnClear = false;
      callbacks[0]?.({
        metadata: { fromCache: false },
        docs: [{ id: 'late-player', data: () => ({ role: 'player', displayName: 'Late' }) }],
      });
    }
  });
  subscribeSessionPlayers('revoked-roster', onPlayers, vi.fn());
  callbacks[0]?.({
    metadata: { fromCache: false },
    docs: [{ id: 'authorized-player', data: () => ({ role: 'player', displayName: 'Authorized' }) }],
  });
  injectLateCallbackOnClear = true;
  errors[0]?.({ code: 'permission-denied' });
  expect(onPlayers).toHaveBeenLastCalledWith([]);
  callbacks[0]?.({
    metadata: { fromCache: false },
    docs: [{ id: 'late-player', data: () => ({ role: 'player', displayName: 'Late' }) }],
  });
  expect(onPlayers).toHaveBeenLastCalledWith([]);

  injectLateCallbackOnClear = false;
  const stopSecond = subscribeSessionPlayers('unsubscribed-roster', onPlayers, vi.fn());
  callbacks[1]?.({
    metadata: { fromCache: false },
    docs: [{ id: 'second-player', data: () => ({ role: 'player', displayName: 'Second' }) }],
  });
  const callsBeforeUnsubscribe = onPlayers.mock.calls.length;
  stopSecond();
  expect(unsubscribers[1]).toHaveBeenCalledTimes(1);
  callbacks[1]?.({
    metadata: { fromCache: false },
    docs: [{ id: 'late-second-player', data: () => ({ role: 'player', displayName: 'Late second' }) }],
  });
  expect(onPlayers).toHaveBeenCalledTimes(callsBeforeUnsubscribe);
});

it('suppresses an earlier airspace phase within the same turn but keeps newer data in the current window', () => {
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });

  callbacks[0]?.(sessionSnapshot(liveTurnData(1, 'lifted', {
    updatedAt: '2026-01-01T00:00:01.000Z',
    shipResources: { aegis: { ore: 2 } },
  })));
  callbacks[0]?.(sessionSnapshot(liveTurnData(1, 'restricted', {
    updatedAt: '2026-01-01T00:00:02.000Z',
  })));
  callbacks[0]?.(sessionSnapshot(liveTurnData(1, 'lifted', {
    updatedAt: '2026-01-01T00:00:03.000Z',
    shipResources: { aegis: { ore: 3 } },
  })));

  expect(onSession).toHaveBeenCalledTimes(2);
  expect(onSession.mock.lastCall?.[0]).toMatchObject({
    currentTurn: 1,
    shipResources: { aegis: { ore: 3 } },
  });
});

it('delivers equal lifecycle snapshots when only current-window data changes', () => {
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });

  callbacks[0]?.(sessionSnapshot(liveTurnData(1, 'lifted', {
    updatedAt: '2026-01-01T00:00:01.000Z',
    shipResources: { aegis: { ore: 2 } },
  })));
  callbacks[0]?.(sessionSnapshot(liveTurnData(1, 'lifted', {
    updatedAt: '2026-01-01T00:00:02.000Z',
    shipResources: { aegis: { ore: 3 } },
  })));

  expect(onSession).toHaveBeenCalledTimes(2);
  expect(onSession.mock.lastCall?.[0]).toMatchObject({
    currentTurn: 1,
    phase: 'active',
    shipResources: { aegis: { ore: 3 } },
  });
});

it('allows the authoritative phase reset for a legitimate next turn', () => {
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });

  callbacks[0]?.(sessionSnapshot(liveTurnData(1, 'lifted', {
    updatedAt: '2026-01-01T00:00:01.000Z',
  })));
  callbacks[0]?.(sessionSnapshot(liveTurnData(2, 'restricted', {
    updatedAt: '2026-01-01T00:00:02.000Z',
  })));

  expect(onSession).toHaveBeenCalledTimes(2);
  expect(onSession.mock.lastCall?.[0]).toMatchObject({ currentTurn: 2 });
  expect(onSession.mock.lastCall?.[0]).toMatchObject({
    turnPhase: { turn: 2, airspace: { state: 'restricted' } },
  });
});

it.each(['success', 'failure', 'debrief', 'closed'] as const)(
  'does not regress a %s session to an actionable phase',
  (terminalPhase) => {
    const { callbacks } = captureSessionListener();
    const onSession = vi.fn();
    subscribeSessionState('s1', 'u1', {
      onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    });

    callbacks[0]?.(sessionSnapshot({ ...sessionData(8), phase: terminalPhase, currentTurn: 2 }));
    callbacks[0]?.(sessionSnapshot(liveTurnData(2, 'restricted', {
      updatedAt: '2026-01-01T00:00:01.000Z',
    })));

    expect(onSession).toHaveBeenCalledTimes(1);
    expect(onSession.mock.lastCall?.[0]).toMatchObject({ phase: terminalPhase });
  },
);

it.each([
  ['closed', 'debrief'],
  ['debrief', 'success'],
  ['success', 'failure'],
] as const)('does not regress terminal lifecycle ordering across turns: %s@2 -> %s@3',
  (acceptedPhase, delayedPhase) => {
    const { callbacks } = captureSessionListener();
    const onSession = vi.fn();
    subscribeSessionState('s1', 'u1', {
      onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    });

    callbacks[0]?.(sessionSnapshot({ ...sessionData(8), phase: acceptedPhase, currentTurn: 2 }));
    callbacks[0]?.(sessionSnapshot({
      ...sessionData(8),
      phase: delayedPhase,
      currentTurn: 3,
      updatedAt: '2026-01-01T00:00:01.000Z',
    }));

    expect(onSession).toHaveBeenCalledTimes(1);
    expect(onSession.mock.lastCall?.[0]).toMatchObject({
      phase: acceptedPhase,
      currentTurn: 2,
    });
  });

it('preserves server authority and lifecycle ordering across listener re-subscription', () => {
  const sessionSnapshotAuthority = {
    hasServerSessionAuthority: false,
  };
  const first = captureSessionListener();
  const onSession = vi.fn();
  const onFreshness = vi.fn();
  const handlers = {
    onSession,
    onSessionFreshness: onFreshness,
    onPlayer: vi.fn(),
    onKicked: vi.fn(),
    onSeats: vi.fn(),
    onError: vi.fn(),
    sessionSnapshotAuthority,
  };
  const unsubscribe = subscribeSessionState('s1', 'u1', {
    ...handlers,
  });
  first.callbacks[0]?.(sessionSnapshot(liveTurnData(2, 'lifted'), false));
  unsubscribe();

  const second = captureSessionListener();
  subscribeSessionState('s1', 'u1', {
    ...handlers,
  });
  second.callbacks[0]?.(sessionSnapshot(liveTurnData(1, 'restricted'), true));

  expect(onSession).toHaveBeenCalledTimes(1);
  expect(onSession.mock.lastCall?.[0]).toMatchObject({ currentTurn: 2 });
  expect(onFreshness.mock.calls).toEqual([[true]]);
  expect(first.unsubscribeSpies.every((unsubscribeSpy) => unsubscribeSpy.mock.calls.length === 1)).toBe(true);
});

it('ignores every delayed projection callback after unsubscribe', () => {
  const { callbacks } = captureSessionListener();
  const onPlayer = vi.fn();
  const onSeats = vi.fn();
  const onPrivateLoyalty = vi.fn();
  const onSetupReceipt = vi.fn();
  const onError = vi.fn();
  const unsubscribe = subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(),
    onPlayer,
    onKicked: vi.fn(),
    onSeats,
    onPrivateLoyalty,
    onSetupReceipt,
    onError,
  });

  unsubscribe();
  callbacks[1]?.({ exists: () => false });
  callbacks[2]?.({ docs: [] });
  callbacks[3]?.({ exists: () => false });
  callbacks[4]?.({ docs: [] });

  expect(onPlayer).not.toHaveBeenCalled();
  expect(onSeats).not.toHaveBeenCalled();
  expect(onPrivateLoyalty).toHaveBeenLastCalledWith(null);
  expect(onSetupReceipt).toHaveBeenLastCalledWith(null);
  expect(onError).not.toHaveBeenCalled();
});

it('does not let an old listener cleanup erase a replacement private projection', () => {
  const first = captureSessionListener();
  const firstPrivateLoyalty = vi.fn();
  const firstRoleBrief = vi.fn();
  const firstSetupReceipt = vi.fn();
  const firstUnsubscribe = subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
    onPrivateLoyalty: firstPrivateLoyalty, onRoleBrief: firstRoleBrief,
    onSetupReceipt: firstSetupReceipt, onError: vi.fn(),
  });
  first.callbacks[3]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'fleet-loyalist', suspicion: 5 }),
  });

  const second = captureSessionListener();
  const secondPrivateLoyalty = vi.fn();
  const secondRoleBrief = vi.fn();
  const secondSetupReceipt = vi.fn();
  const secondUnsubscribe = subscribeSessionState('s2', 'u2', {
    onSession: vi.fn(), onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(),
    onPrivateLoyalty: secondPrivateLoyalty, onRoleBrief: secondRoleBrief,
    onSetupReceipt: secondSetupReceipt, onError: vi.fn(),
  });
  second.callbacks[3]?.({
    metadata: { fromCache: false },
    exists: () => true,
    get: () => ({ type: 'loyalty', kind: 'wolf-agent', suspicion: 0 }),
  });

  firstUnsubscribe();
  expect(secondPrivateLoyalty).toHaveBeenLastCalledWith({ kind: 'wolf-agent', suspicion: 0 });
  expect(secondRoleBrief).not.toHaveBeenCalled();
  expect(secondSetupReceipt).not.toHaveBeenCalled();
  first.callbacks[3]?.({ exists: () => false });
  expect(secondPrivateLoyalty).toHaveBeenLastCalledWith({ kind: 'wolf-agent', suspicion: 0 });

  secondUnsubscribe();
  expect(secondPrivateLoyalty).toHaveBeenLastCalledWith(null);
  expect(secondRoleBrief).toHaveBeenLastCalledWith(null);
  expect(secondSetupReceipt).toHaveBeenLastCalledWith(null);
});

it('keeps malformed and legacy lifecycle fields safe without throwing or inventing authority', () => {
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });

  expect(() => {
    callbacks[0]?.(sessionSnapshot({ ...sessionData(8), phase: 'legacy-phase', currentTurn: 'old' }));
    callbacks[0]?.(sessionSnapshot(liveTurnData(1, 'restricted', {
      updatedAt: '2026-01-01T00:00:01.000Z',
    })));
  }).not.toThrow();
  expect(onSession).toHaveBeenCalledTimes(2);
});

it('recovers a failed GM manifest listener and callable without reload, then cancels late work on stop', async () => {
  vi.useFakeTimers();
  const snapshots: Array<(snapshot: unknown) => void> = [];
  const failures: Array<(error: unknown) => void> = [];
  const stops: Array<ReturnType<typeof vi.fn>> = [];
  vi.mocked(onSnapshot).mockImplementation(((_query: unknown, optionsOrNext: unknown,
    callbackOrError: unknown, error?: unknown) => {
    const hasOptions = typeof optionsOrNext !== 'function';
    const next = (hasOptions ? callbackOrError : optionsOrNext) as (snapshot: unknown) => void;
    const onError = (hasOptions ? error : callbackOrError) as (error: unknown) => void;
    snapshots.push(next);
    failures.push(onError);
    const stop = vi.fn();
    stops.push(stop);
    return stop;
  }) as never);
  const read = vi.fn()
    .mockRejectedValueOnce({ code: 'functions/unavailable' })
    .mockResolvedValue({ data: { instances: [{ id: 'current-gm' }] } });
  vi.mocked(httpsCallable).mockReturnValue(read as never);
  const onInstances = vi.fn();
  const onError = vi.fn();
  const stop = subscribeGmInstances('s1', onInstances, onError);
  try {
    snapshots[0]?.({ metadata: { fromCache: false } });
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onInstances).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onInstances).toHaveBeenLastCalledWith([{ id: 'current-gm' }]);

    failures[0]?.({ code: 'unavailable' });
    expect(stops[0]).toHaveBeenCalled();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(snapshots).toHaveLength(2);
    const reads = read.mock.calls.length;
    snapshots[0]?.({ metadata: { fromCache: false } });
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(reads);

    let resolveLate: ((value: unknown) => void) | undefined;
    read.mockImplementationOnce(() => new Promise((resolve) => { resolveLate = resolve; }));
    snapshots[1]?.({ metadata: { fromCache: false } });
    const published = onInstances.mock.calls.length;
    stop();
    resolveLate?.({ data: { instances: [{ id: 'late-gm' }] } });
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onInstances).toHaveBeenCalledTimes(published);
    expect(stops[1]).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it.each(['permission-denied', 'not-found'])('does not retry a denied GM manifest or publish its late response (%s)', async (code) => {
  vi.useFakeTimers();
  let publish: ((snapshot: unknown) => void) | undefined;
  let fail: ((error: unknown) => void) | undefined;
  const stopListener = vi.fn();
  vi.mocked(onSnapshot).mockImplementation(((_query: unknown, optionsOrNext: unknown,
    callbackOrError: unknown, error?: unknown) => {
    const hasOptions = typeof optionsOrNext !== 'function';
    publish = (hasOptions ? callbackOrError : optionsOrNext) as typeof publish;
    fail = (hasOptions ? error : callbackOrError) as typeof fail;
    return stopListener;
  }) as never);
  let resolveRead: ((value: unknown) => void) | undefined;
  const read = vi.fn(() => new Promise((resolve) => { resolveRead = resolve; }));
  vi.mocked(httpsCallable).mockReturnValue(read as never);
  const onInstances = vi.fn();
  const onError = vi.fn();
  const stop = subscribeGmInstances('s1', onInstances, onError);
  try {
    publish?.({ metadata: { fromCache: false } });
    fail?.({ code });
    resolveRead?.({ data: { instances: [{ id: 'revoked-gm' }] } });
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onError).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();
    expect(onInstances).not.toHaveBeenCalled();
    expect(stopListener).toHaveBeenCalled();
  } finally {
    stop();
    vi.useRealTimers();
  }
});

it('retains private crisis configuration on reconnect and rejects malformed kinds', async () => {
  const { subscribeGmCrisisState } = await import('./firestore');
  let publish: ((snapshot: unknown) => void) | undefined;
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callbackOrError: unknown) => {
    publish = (typeof optionsOrCallback === 'function' ? optionsOrCallback : callbackOrError) as
      (snapshot: unknown) => void;
    return vi.fn();
  }) as never);
  const onState = vi.fn();
  const stop = subscribeGmCrisisState('s1', onState);
  const record = { sessionId: 's1', crisisId: 'crisis-1', state: 'draft', revision: 1,
    title: 'Election', details: 'Private notes', crisisKind: 'presidential-election',
    configurationOverride: 'Facilitator adaptation.' };
  publish?.({ metadata: { fromCache: false }, exists: () => true, data: () => record });
  expect(onState).toHaveBeenLastCalledWith(record);
  publish?.({ metadata: { fromCache: false }, exists: () => true,
    data: () => ({ ...record, crisisKind: 'unknown' }) });
  expect(onState).toHaveBeenLastCalledWith(null);
  stop();
});

it('reads only valid server crisis reports and drops hidden fields, cached drafts and late callbacks', async () => {
  const { subscribeCrisisReport } = await import('./firestore');
  let publish!: (snapshot: unknown) => void;
  let fail!: () => void;
  vi.mocked(onSnapshot).mockImplementationOnce(((_ref: unknown, _options: unknown, next: typeof publish, error: typeof fail) => {
    publish = next; fail = error; return vi.fn();
  }) as never);
  const received = vi.fn();
  const error = vi.fn();
  const stop = subscribeCrisisReport('s1', received, error);
  const raw = { sessionId: 's1', crisisId: 'vessel', state: 'delivered', revision: 2, title: 'Report', body: 'Public scouting facts', details: 'Secret trap', configurationOverride: 'Private adaptation' };
  const snapshot = (data: object, fromCache = false) => ({ exists: () => true, data: () => data, metadata: { fromCache } });
  publish(snapshot(raw, true));
  expect(received).not.toHaveBeenCalled();
  publish(snapshot(raw));
  expect(received).toHaveBeenLastCalledWith({ sessionId: 's1', crisisId: 'vessel', state: 'delivered', revision: 2, title: 'Report', body: 'Public scouting facts' });
  for (const invalid of [{ ...raw, state: 'draft' }, { ...raw, sessionId: 's2' }, { ...raw, body: 'x'.repeat(4001) }]) {
    publish(snapshot(invalid)); expect(received).toHaveBeenLastCalledWith(null);
  }
  fail(); expect(error).toHaveBeenCalledOnce();
  stop(); received.mockClear(); publish(snapshot(raw)); fail();
  expect(received).not.toHaveBeenCalled(); expect(error).toHaveBeenCalledOnce();
});


it('restores valid outbreak details and rejects malformed private projections', async () => {
  const { subscribeGmCrisisState } = await import('./firestore');
  let publish!: (snapshot: unknown) => void;
  vi.mocked(onSnapshot).mockImplementation(((_reference: unknown, optionsOrCallback: unknown,
    callbackOrError: unknown) => {
    publish = (typeof optionsOrCallback === 'function' ? optionsOrCallback : callbackOrError) as typeof publish;
    return vi.fn();
  }) as never);
  const onState = vi.fn();
  const stop = subscribeGmCrisisState('s1', onState);
  const diseaseOutbreak = { affectedShipIds: ['aegis'], workRestrictions: 'Limited work.', escalationRisk: 'Further spread.' };
  const record = { sessionId: 's1', crisisId: 'outbreak', state: 'draft', revision: 1,
    title: 'Outbreak', details: 'Private', crisisKind: 'disease-outbreak', configurationOverride: '', diseaseOutbreak };
  const emit = (value: unknown) => publish({ metadata: { fromCache: false }, exists: () => true, data: () => ({ ...record, diseaseOutbreak: value }) });
  emit(diseaseOutbreak);
  expect(onState).toHaveBeenLastCalledWith(record);
  for (const value of [null, { ...diseaseOutbreak, workRestrictions: ' ' }, { ...diseaseOutbreak, affectedShipIds: ['aegis', 'aegis'] }]) {
    emit(value);
    expect(onState).toHaveBeenLastCalledWith(null);
  }
  stop();
});


it.each([true, false, 'true', undefined])('projects only an explicit server setup confirmation: %s', (setupConfirmed) => {
  const { callbacks } = captureSessionListener();
  const onSession = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession, onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
  });
  callbacks[0]?.(sessionSnapshot(liveTurnData(0, 'restricted', { setupConfirmed })));
  expect(onSession).toHaveBeenCalledTimes(1);
  expect(onSession.mock.lastCall?.[0].setupConfirmed).toBe(setupConfirmed === true ? true : undefined);
});

it('hydrates the operational Maliades member view through the real session parser and repeated audience filter', () => {
  const operational = {type: 'maliades-operational-view', revision: 3, attackId: 'attack-2', attackCycle: 2,
    launched: true, damage: 2, destroyed: false, mediumResolved: true, shortResolved: true};
  const member = {id: 's1', name: 'Current fleet', joinCode: '1234', phase: 'active', currentTurn: 2,
    activeVesselIds: ['dione'], activeRoleIds: ['dione-engineer'],
    shuttleDockings: [{shuttleId: 'maliades', shipId: 'dione', dockedAt: '2026-10-03T12:00:00.000Z'}],
    memberSessionScope: {groupId: 'fleet-2', vesselIds: ['dione'], craftIds: ['maliades']},
    maliadesState: operational};
  const session = sessionFrom('s1', member);
  expect(session.maliadesState).toEqual(operational);
  expect(session.maliadesState).not.toHaveProperty('medium');
  expect(session.maliadesState).not.toHaveProperty('short');
  expect(sessionFrom('s1', {...member, maliadesState: {...operational, targetId: 'private-wolf'}}).maliadesState).toBeUndefined();
});

it('projects only complete facilitator automatic-procedure receipts from the server', () => {
  const { callbacks, unsubscribeSpies } = captureSessionListener();
  const onDetails = vi.fn();
  const stop = subscribeGmActionAuditDetails('s1', onDetails);
  const detail = {
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', action: 'blacksmith-repair',
    requestId: 'repair-1', revision: 2, resolutionSource: 'server-rules', audience: 'facilitator',
    choice: { hostShipId: 'icebreaker', systemIds: ['reactor'] },
    result: { status: 'committed', materialsRemaining: 1 },
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: '2026-11-14T12:00:00.000Z',
  };
  const publish = (docs: readonly Record<string, unknown>[], fromCache = false) => callbacks[0]?.({
    metadata: { fromCache },
    docs: docs.map((data) => ({ id: String(data.requestId), data: () => data })),
  });

  expect(onDetails).toHaveBeenLastCalledWith([]);
  publish([detail], true);
  expect(onDetails).toHaveBeenLastCalledWith([]);
  publish([
    detail,
    { ...detail, requestId: 'foreign', sessionId: 's2' },
    { ...detail, requestId: 'metadata-only', redactionPolicy: 'action-audit-metadata-only-v1' },
    { ...detail, requestId: 'member', audience: 'member' },
    { ...detail, requestId: 'forged-source', resolutionSource: 'facilitator' },
    { ...detail, requestId: 'unknown-action', action: 'forged' },
  ]);
  expect(onDetails).toHaveBeenLastCalledWith([{
    requestId: 'repair-1', action: 'blacksmith-repair', actorUid: 'holder', revision: 2,
    resolutionSource: 'server-rules',
    choice: { hostShipId: 'icebreaker', systemIds: ['reactor'] },
    result: { status: 'committed', materialsRemaining: 1 },
    createdAt: '2026-11-14T12:00:00.000Z',
  }]);
  stop();
  expect(unsubscribeSpies[0]).toHaveBeenCalledTimes(1);
});

it('keeps automatic receipts in view however many facilitator rulings arrive (#115)', () => {
  const { callbacks, errors, unsubscribeSpies } = captureSessionListener();
  vi.mocked(where).mockClear();
  const onDetails = vi.fn();
  const stop = subscribeGmActionAuditDetails('s1', onDetails);
  // Each audience has its own newest-first page, so counter clicks cannot crowd out automatic receipts.
  expect(callbacks).toHaveLength(2);
  expect(where).toHaveBeenCalledWith('resolutionSource', 'in', ['server-random', 'server-rules']);
  expect(where).toHaveBeenCalledWith('resolutionSource', '==', 'facilitator');
  const base = {
    schemaVersion: 1, sessionId: 's1', actorUid: 'holder', revision: 2, audience: 'facilitator',
    redactionPolicy: 'action-audit-gm-detail-v1', createdAt: '2026-11-14T12:00:00.000Z',
  };
  const automatic = {
    ...base, action: 'blacksmith-repair', requestId: 'repair-1', resolutionSource: 'server-rules',
    choice: { hostShipId: 'icebreaker' }, result: { status: 'committed' },
  };
  const rulings = Array.from({ length: 40 }, (_, index) => ({
    ...base, action: 'ship-resource-adjustment', requestId: `click-${index}`, resolutionSource: 'facilitator',
    choice: { shipId: 'aegis', resourceId: 'fuel', delta: 1 }, result: { amount: index },
  }));
  const publish = (listener: number, docs: readonly Record<string, unknown>[]) => callbacks[listener]?.({
    metadata: { fromCache: false },
    docs: docs.map((data) => ({ id: String(data.requestId), data: () => data })),
  });

  publish(0, [automatic]);
  publish(1, rulings);
  const shown = onDetails.mock.lastCall?.[0] as readonly { requestId: string; resolutionSource: string }[];
  expect(shown).toHaveLength(41);
  expect(shown.filter((detail) => detail.resolutionSource === 'facilitator')).toHaveLength(40);
  expect(shown.map((detail) => detail.requestId)).toContain('repair-1');

  // One audience failing (for example while its index builds) leaves the other in view.
  errors[1]?.(new Error('index building'));
  expect((onDetails.mock.lastCall?.[0] as readonly { requestId: string }[]).map((detail) => detail.requestId))
    .toEqual(['repair-1']);
  stop();
  expect(unsubscribeSpies[0]).toHaveBeenCalledTimes(1);
  expect(unsubscribeSpies[1]).toHaveBeenCalledTimes(1);
  expect(onDetails).toHaveBeenLastCalledWith([]);
});

it('reads which ships reached New Eden and drops a malformed closure (#580)', () => {
  const value = sessionFrom('closures', {
    ...sessionData(12),
    shipActionClosures: {
      aegis: { reason: 'reached-new-eden', cycle: 4 },
      dione: { reason: 'went-home', cycle: 4 },
    },
  });
  expect(value.shipActionClosures).toEqual({ aegis: { reason: 'reached-new-eden', cycle: 4 } });
});

it('reads a ship whose Reactor was given to the Station (#578)', () => {
  const value = sessionFrom('reactor-closure', {
    ...sessionData(12),
    shipActionClosures: { shepherd: { reason: 'reactor-given-to-station', cycle: 1 } },
  });
  expect(value.shipActionClosures).toEqual({ shepherd: { reason: 'reactor-given-to-station', cycle: 1 } });
});

it('reads how a ship reached New Eden and drops an unknown route (#587)', () => {
  const value = sessionFrom('closures-via', {
    ...sessionData(12),
    shipActionClosures: {
      aegis: { reason: 'reached-new-eden', via: 'ring', cycle: 4 },
      dione: { reason: 'reached-new-eden', via: 'nebula', cycle: 5 },
      shepherd: { reason: 'reached-new-eden', via: 'wormhole', cycle: 5 },
    },
  });
  expect(value.shipActionClosures).toEqual({
    aegis: { reason: 'reached-new-eden', via: 'ring', cycle: 4 },
    dione: { reason: 'reached-new-eden', via: 'nebula', cycle: 5 },
  });
});

it('reads a ship lost in the Deep Nebula with the people lost aboard it (#581)', () => {
  const value = sessionFrom('lost-closure', {
    ...sessionData(12),
    shipActionClosures: { aegis: { reason: 'lost-in-nebula', cycle: 4, populationLost: 3000 } },
  });
  expect(value.shipActionClosures).toEqual({ aegis: { reason: 'lost-in-nebula', cycle: 4, populationLost: 3000 } });
});

it('E1.1 keeps the server-projected candidate debrief through the member re-projection', () => {
  const debriefSnapshot = {
    type: 'session-debrief', version: 1, source: 'candidate', result: 'success', cause: 'candidate-complete',
    cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z', committedAt: '2026-10-05T12:01:00.000Z',
    outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'N',
      cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z' },
    candidate: { code: 'N', groups: [{
      requirements: [{ id: 'paid-crossing', status: 'met' }],
      rolls: [{ id: 'passage', face: 5, result: 'success' }],
      losses: [{ shipId: 'shepherd', reason: 'left-behind' }],
      humanCalls: [{ id: 'ring-ruling', cycle: 4 }],
      path: [{ action: 'ring-passage', result: 'crossed', shipId: 'shepherd', fuelSpent: 2 }],
    }] },
  };
  const value = sessionFrom('scoped-debrief', {
    phase: 'debrief', activeVesselIds: ['aegis', 'shepherd'], debriefSnapshot,
    memberSessionScope: { groupId: 'fleet-2', vesselIds: ['shepherd'], craftIds: [] },
  });
  expect(value.debriefSnapshot).toEqual(debriefSnapshot);
});

it('E1.1 keeps facilitator audience markers when the GM reads the raw session document', () => {
  const value = sessionFrom('gm-debrief', {
    phase: 'debrief', activeVesselIds: ['aegis'],
    debriefSnapshot: {
      type: 'session-debrief', version: 1, source: 'candidate', result: 'success', cause: 'candidate-complete',
      cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z', committedAt: '2026-10-05T12:01:00.000Z',
      outcome: { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'P',
        cycle: 4, occurredAt: '2026-10-05T12:00:00.000Z' },
      candidate: { code: 'P', groups: [{ groupId: 'fleet-1', requirements: [], rolls: [], losses: [],
        humanCalls: [{ id: 'station-ruling', cycle: 4, audience: 'gm' }] }] },
    },
  });
  expect(value.debriefSnapshot?.candidate?.groups).toEqual([{ groupId: 'fleet-1', requirements: [], rolls: [], losses: [],
    humanCalls: [{ id: 'station-ruling', cycle: 4, audience: 'gm' }] }]);
});

it('E1.2 parses a success-review debrief frozen from a committed candidate success', () => {
  const outcome = { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'P',
    cycle: 2, occurredAt: '2026-12-01T12:00:00.000Z' };
  const value = sessionFrom('success-review', { phase: 'debrief', debriefSnapshot: { type: 'session-debrief', version: 1,
    source: 'success-review', result: 'success', cause: 'candidate-complete', cycle: 2,
    occurredAt: outcome.occurredAt, committedAt: '2026-12-01T12:01:00.000Z', outcome } });
  expect(value.debriefSnapshot).toMatchObject({ source: 'success-review', result: 'success', outcome });
});

it('#583 keeps only a well-formed own candidate disposition from the server player record', () => {
  const listeners = new Map<string, (snapshot: unknown) => void>();
  vi.mocked(doc).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
  vi.mocked(onSnapshot).mockImplementation(((reference: { path?: string }, _options: unknown, callback: (snapshot: unknown) => void) => {
    if (reference?.path) listeners.set(reference.path, callback); return vi.fn();
  }) as never);
  const onPlayer = vi.fn();
  const stop = subscribeSessionState('s1', 'u1', { onSession: vi.fn(), onPlayer, onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn() });
  const publish = (data: Record<string, unknown>) => listeners.get('sessions/s1/players/u1')!({ metadata: { fromCache: false },
    exists: () => true, data: () => data, get: (field: string) => data[field] });
  const crew = { connected: true, role: 'player', fleetGroupId: 'fleet-1', displayName: 'Crew',
    joinedAt: '2026-01-01T00:00:00.000Z' };

  publish({ ...crew, candidateDisposition: { code: 'N', outcome: 'left-behind', cycle: 6 } });
  expect(onPlayer).toHaveBeenLastCalledWith(expect.objectContaining({
    candidateDisposition: { code: 'N', outcome: 'left-behind', cycle: 6 } }));

  publish({ ...crew, candidateDisposition: { code: 'N', outcome: 'left-behind', cycle: 6, groupId: 'fleet-1' } });
  expect(onPlayer.mock.lastCall?.[0]).not.toHaveProperty('candidateDisposition');
  stop();
});

it('#628 delivers who operates the AEGIS Battle Sheet and the Admiral reasons in the private GM summary', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'] as const;
  const summary = {
    battleSheetOperator: 'admiral',
    commander: { status: 'no-commander', actors: [] },
    commandAndControl: { status: 'pending', actors: [{ uid: 'admiral-1', connected: false }], reason: 'admiral-disconnected' },
    forceField: { status: 'not-needed' },
    range: { range: 'long-range', status: 'pending', actors: [], actionCount: 1, reason: 'no-configured-admiral' },
  };
  const state = {
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision: 2, preparationRevision: 1,
    currentStep: 'targeting', deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-admiral', memberResults: [], decisionSummary: summary,
    preparation: { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      generatedAt: '2026-09-12T22:00:00.000Z', pursuitPressure: { navigationRevision: 0, groupValues: {} },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
    },
  };
  const send = (value: unknown) => callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => value });

  send(state);
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: summary }));
  send({ ...state, revision: 3, decisionSummary: { ...summary, battleSheetOperator: 'wing-commander' } });
  expect(onState).toHaveBeenLastCalledWith(null);
});

it('#628 review nit: delivers a range summary waiting for a configured operator who is away from the AEGIS console', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['aegis', 'dione', 'icebreaker', 'quellon', 'shepherd', 'refinery-124'] as const;
  const state = {
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision: 2, preparationRevision: 1,
    currentStep: 'targeting', deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-admiral', memberResults: [],
    preparation: { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      generatedAt: '2026-09-12T22:00:00.000Z', pursuitPressure: { navigationRevision: 0, groupValues: {} },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
    },
  };
  const send = (value: unknown) => callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => value });
  for (const [battleSheetOperator, reason] of [['admiral', 'no-current-admiral'],
    ['executive-officer', 'no-current-executive-officer']] as const) {
    const summary = { battleSheetOperator, commander: { status: 'no-commander', actors: [] },
      commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
      range: { range: 'long-range', status: 'pending', actors: [], actionCount: 1, reason } };
    send({ ...state, decisionSummary: summary });
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: summary }));
  }
});

it('delivers a summary that places AEGIS in the other part of a split fleet (#655)', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['dione', 'icebreaker', 'quellon'] as const;
  const state = {
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision: 2, preparationRevision: 1,
    currentStep: 'long-range', deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-split', memberResults: [],
    preparation: { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      generatedAt: '2026-09-12T22:00:00.000Z', pursuitPressure: { navigationRevision: 0, groupValues: {} },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
    },
  };
  const summary = { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
    commandAndControl: { status: 'unavailable', actors: [], reason: 'aegis-in-other-part' }, forceField: { status: 'not-needed' },
    range: { range: 'long-range', status: 'pending', actors: [], actionCount: 1, reason: 'aegis-in-other-part' } };
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({ ...state, decisionSummary: summary }) });
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: summary }));
});

// #635: a range whose locked dice belong to a former Battle Sheet operator waits on the facilitator.
it('delivers a summary naming a range held for a former Battle Sheet operator (#635)', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['dione', 'icebreaker', 'quellon'] as const;
  const state = {
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision: 2, preparationRevision: 1,
    currentStep: 'long-range', deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-split', memberResults: [],
    preparation: { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      generatedAt: '2026-09-12T22:00:00.000Z', pursuitPressure: { navigationRevision: 0, groupValues: {} },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
    },
  };
  const summary = { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
    commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
    range: { range: 'long-range', status: 'targets-required', actors: [], actionCount: 1, selectedActionCount: 1,
      reason: 'lock-holder-not-operator' } };
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({ ...state, decisionSummary: summary }) });
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: summary }));

  // R3-S1: a seated operator who is away or offline still holds the dice, and the summary names them.
  const away = { ...summary, range: { ...summary.range, actors: [{ uid: 'xo-1', connected: false }],
    reason: 'lock-holder-away' } };
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({ ...state, decisionSummary: away }) });
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: away }));
});

// #596: a support-only range waiting on support-weapon targets reaches the GM with its own reason.
it('delivers a summary naming a support-only range that waits for support-weapon targets (#596)', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['dione', 'icebreaker', 'quellon'] as const;
  const state = {
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision: 2, preparationRevision: 1,
    currentStep: 'short-range', deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-support', memberResults: [],
    preparation: { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      generatedAt: '2026-09-12T22:00:00.000Z', pursuitPressure: { navigationRevision: 0, groupValues: {} },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
    },
  };
  const summary = { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
    commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
    range: { range: 'short-range', status: 'pending', actors: [{ uid: 'xo-1', connected: true }], actionCount: 0,
      reason: 'support-targets-pending' } };
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({ ...state, decisionSummary: summary }) });
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: summary }));
});

// #596: the server keeps the summary's range reason one every GM tab parses and sends the support-only
// wait beside it; a current tab reads the wait, and an unknown or stale note changes nothing.
it('reads the support-only wait the server sends beside the summary (#596)', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['dione', 'icebreaker', 'quellon'] as const;
  const state = {
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision: 2, preparationRevision: 1,
    currentStep: 'short-range', deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-support', memberResults: [],
    preparation: { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      generatedAt: '2026-09-12T22:00:00.000Z', pursuitPressure: { navigationRevision: 0, groupValues: {} },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
    },
  };
  const summary = { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
    commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
    range: { range: 'short-range', status: 'pending', actors: [{ uid: 'xo-1', connected: true }], actionCount: 0,
      reason: 'automatic-progress-pending' } };
  const deliver = (note: unknown) => callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true,
    data: () => ({ ...state, decisionSummary: summary, decisionSummaryRangeReason: note }) });
  deliver({ range: 'short-range', reason: 'support-targets-pending' });
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: { ...summary,
    range: { ...summary.range, reason: 'support-targets-pending' } } }));
  for (const note of [{ range: 'medium-range', reason: 'support-targets-pending' },
    { range: 'short-range', reason: 'something-newer' }, 'malformed']) {
    deliver(note);
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: summary }));
  }
});

// #596 review N5: the note beside the summary relabels only the general automatic-progress reason, so a
// stale note never hides a wait the summary names. A characterization, not test-first.
it('keeps every other stored range reason whatever note travels beside the summary (#596 review N5)', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['dione', 'icebreaker', 'quellon'] as const;
  const state = {
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision: 2, preparationRevision: 1,
    currentStep: 'short-range', deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-support', memberResults: [],
    preparation: { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      generatedAt: '2026-09-12T22:00:00.000Z', pursuitPressure: { navigationRevision: 0, groupValues: {} },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
    },
  };
  const summary = { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
    commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
    range: { range: 'short-range', status: 'pending', actors: [{ uid: 'xo-1', connected: false }], actionCount: 0,
      reason: 'lock-holder-away' } };
  callbacks[0]?.({ metadata: { fromCache: false }, exists: () => true, data: () => ({ ...state,
    decisionSummary: summary, decisionSummaryRangeReason: { range: 'short-range', reason: 'support-targets-pending' } }) });
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: summary }));
});

// #596 (0.6.1): the note also names the support holders a support-only range waits for, and says when a
// support record holds a pending range. A malformed note, or one for another range, changes nothing.
it('reads the support holders a range waits for and a support record that holds it, from the note (#596)', () => {
  const { callbacks } = captureSessionListener();
  const onState = vi.fn();
  subscribeGmWolfAttackState('s1', onState);
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['dione', 'icebreaker', 'quellon'] as const;
  const state = {
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision: 2, preparationRevision: 1,
    currentStep: 'short-range', deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-support', memberResults: [],
    preparation: { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      generatedAt: '2026-09-12T22:00:00.000Z', pursuitPressure: { navigationRevision: 0, groupValues: {} },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
    },
  };
  const support = { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
    commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' },
    range: { range: 'short-range', status: 'pending', actors: [{ uid: 'xo-1', connected: true }], actionCount: 0,
      reason: 'automatic-progress-pending' } };
  const weapons = { ...support, range: { range: 'short-range', status: 'pending',
    actors: [{ uid: 'xo-1', connected: true }], actionCount: 1 } };
  const deliver = (summary: unknown, note: unknown) => callbacks[0]?.({ metadata: { fromCache: false },
    exists: () => true, data: () => ({ ...state, decisionSummary: summary, decisionSummaryRangeReason: note }) });
  const holders = [{ uid: 'recycler-1', connected: false, sourceId: 'boa' },
    { uid: 'wing-1', connected: true, sourceId: 'fighter-wing-alpha' }];

  deliver(support, { range: 'short-range', reason: 'support-choices-pending', holders });
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: { ...support,
    range: { ...support.range, reason: 'support-choices-pending', supportHolders: holders } } }));
  deliver(weapons, { range: 'short-range', reason: 'support-record-unreadable' });
  expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: { ...weapons,
    range: { ...weapons.range, reason: 'support-record-unreadable' } } }));
  for (const note of [
    { range: 'short-range', reason: 'support-choices-pending', holders: [] },
    { range: 'short-range', reason: 'support-choices-pending', holders: [{ uid: 'recycler-1', connected: false, sourceId: 'ram' }] },
    { range: 'short-range', reason: 'support-choices-pending' },
    { range: 'medium-range', reason: 'support-record-unreadable' },
  ]) {
    deliver(support, note);
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: support }));
  }
});

// While the fleet is split, the member projection names the reader's part (ticket 644).
it('hydrates the ships a split fleet part reaches, and nothing for a whole fleet or malformed value', () => {
  expect(sessionFrom('split', { ...sessionData(12), broadcastAudience: { vesselIds: ['aegis', 'dione'] } })
    .broadcastAudience).toEqual({ vesselIds: ['aegis', 'dione'] });
  expect(sessionFrom('whole', sessionData(12)).broadcastAudience).toBeUndefined();
  expect(sessionFrom('malformed', { ...sessionData(12), broadcastAudience: { vesselIds: ['aegis', 7] } })
    .broadcastAudience).toBeUndefined();
});

// Table parity C1: the member's discovery projection carries its own part's
// pursuit receipt. Keep a well-formed one; drop a malformed one without
// rejecting the rest of the projection.
it('keeps the part\'s own well-formed pursuit receipt from the discovery projection and drops a malformed one', () => {
  vi.mocked(doc).mockImplementation(((_db: unknown, path: string) => ({ path })) as never);
  const { callbacks } = captureSessionListener();
  const firstCall = vi.mocked(onSnapshot).mock.calls.length;
  const onPlayerDiscovery = vi.fn();
  subscribeSessionState('s1', 'u1', {
    onSession: vi.fn(), onPlayerDiscovery, onGmDiscovery: vi.fn(),
    onPlayer: vi.fn(), onKicked: vi.fn(), onSeats: vi.fn(), onError: vi.fn(),
    sessionSnapshotAuthority: sessionSnapshotAuthorityFor('s1', 'u1'),
  });
  const listenerFor = (path: string) => {
    const index = vi.mocked(onSnapshot).mock.calls.slice(firstCall)
      .findIndex(([reference]) => (reference as { path?: string } | undefined)?.path === path);
    return callbacks[index];
  };
  listenerFor('sessions/s1')?.(sessionSnapshot(liveTurnData(2, 'lifted', { pursuitGroups: { 'fleet-1': 8 } }), false));
  const receipt = { cause: 'cycle', scoreBefore: 1, scoreAfter: 8, distanceBefore: 6, distanceAfter: 1,
    cycleRise: 2, shipLeftPlay: true };
  const discovery = (pursuitChange: unknown, revision: number) => {
    const fields: Record<string, unknown> = { groupId: 'fleet-1', shipId: 'aegis', currentCoordinate: '1413',
      knownCoordinates: ['0000', '1413'], knownSystems: { 'system-01': '0000' },
      pursuitDistance: 1, pursuitValue: 8, pursuitChange, navigationLogs: [], revision };
    return { metadata: { fromCache: false }, exists: () => true, data: () => fields,
      get: (field: string) => fields[field] };
  };
  const discoveryListener = listenerFor('sessions/s1/playerDiscoveries/u1');

  discoveryListener?.(discovery(receipt, 3));
  expect(onPlayerDiscovery).toHaveBeenLastCalledWith(expect.objectContaining({ pursuitValue: 8, pursuitChange: receipt }));
  discoveryListener?.(discovery({ ...receipt, groupId: 'fleet-2' }, 4));
  expect(onPlayerDiscovery).toHaveBeenLastCalledWith(expect.objectContaining({ pursuitValue: 8, revision: 4 }));
  expect(onPlayerDiscovery.mock.lastCall?.[0]).not.toHaveProperty('pursuitChange');
  vi.mocked(doc).mockReset();
});

// #596 (0.6.1 risk review B3, B4): a range note relabels only the ranges its reason is for. A range that is no longer
// pending is not relabelled as held (review CL1), a support-choice note never replaces an operator reason (CL2), and
// a support record that holds the range never hides an operator reason that is also true, such as an absent lock
// holder (B4). Adopted from the review's probe rows, with the B4 rows added.
describe('#596 range notes keep the reasons they are not for', () => {
  const composition = firstTurnWolfAttackComposition();
  const targetRing = ['dione', 'icebreaker', 'quellon'] as const;
  const state = {
    type: 'wolf-attack-state', status: 'declared', turn: 1, revision: 2, preparationRevision: 1,
    currentStep: 'short-range', deadlineAt: '2026-09-12T23:00:00.000Z', airspaceLocked: true,
    parkedCraftIds: [], launchedCraftIds: [], attackId: 'wolf-attack-support', memberResults: [],
    preparation: { turn: 1, revision: 1, shipIds: [...composition.shipIds], targetMode: 'pre-rolled',
      targetAssignments: [], modifiers: [], notes: '' },
    calculationReceipt: {
      type: 'wolf-combat-calculation-stage', version: 1, turn: 1, step: 'targeting',
      generatedAt: '2026-09-12T22:00:00.000Z', pursuitPressure: { navigationRevision: 0, groupValues: {} },
      composition: { shipIds: [...composition.shipIds], counts: { ...composition.counts }, damageCapacity: composition.damageCapacity },
      targeting: resolveWolfTargeting(composition, {}, targetRing, () => 0),
    },
  };
  const base = { battleSheetOperator: 'executive-officer', commander: { status: 'no-commander', actors: [] },
    commandAndControl: { status: 'passed', actors: [] }, forceField: { status: 'not-needed' } };
  const listen = () => {
    const { callbacks } = captureSessionListener();
    const onState = vi.fn();
    subscribeGmWolfAttackState('s1', onState);
    const deliver = (summary: unknown, note: unknown) => callbacks[0]?.({ metadata: { fromCache: false },
      exists: () => true, data: () => ({ ...state, decisionSummary: summary, decisionSummaryRangeReason: note }) });
    return { onState, deliver };
  };

  it('does not relabel a range that is no longer pending as held on a support record', () => {
    const { onState, deliver } = listen();
    const locked = { ...base, range: { range: 'short-range', status: 'targets-required',
      actors: [{ uid: 'xo-1', connected: true }], actionCount: 1, selectedActionCount: 1 } };
    deliver(locked, { range: 'short-range', reason: 'support-record-unreadable' });
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: locked }));
  });

  it('keeps an absent lock holder\'s reason when the note names support holders', () => {
    const { onState, deliver } = listen();
    const away = { ...base, range: { range: 'short-range', status: 'pending', actors: [{ uid: 'xo-1', connected: false }],
      actionCount: 0, reason: 'lock-holder-away' } };
    deliver(away, { range: 'short-range', reason: 'support-choices-pending',
      holders: [{ uid: 'recycler-1', connected: true, sourceId: 'boa' }] });
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: away }));
  });

  it.each(['lock-holder-away', 'lock-holder-not-operator', 'no-current-executive-officer', 'no-configured-executive-officer'])(
    'keeps the operator reason %s when the note says a support record holds the range', (reason) => {
      const { onState, deliver } = listen();
      const pending = { ...base, range: { range: 'short-range', status: 'pending',
        actors: [{ uid: 'xo-1', connected: false }], actionCount: 1, reason } };
      deliver(pending, { range: 'short-range', reason: 'support-record-unreadable' });
      expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: pending }));
    });

  it('reads an uncharged range held on an unreadable support record as held, not as automatic progress', () => {
    const { onState, deliver } = listen();
    const uncharged = { ...base, range: { range: 'short-range', status: 'pending',
      actors: [{ uid: 'xo-1', connected: true }], actionCount: 0, reason: 'automatic-progress-pending' } };
    deliver(uncharged, { range: 'short-range', reason: 'support-record-unreadable' });
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: expect.objectContaining({
      range: expect.objectContaining({ status: 'pending', reason: 'support-record-unreadable' }) }) }));
  });

  // #596 (0.6.2, the 0.6.1 review's N3, B4 and R2-N2): each cause that holds a pending range travels to the
  // facilitator as a range hold, beside any operator reason, and relabels only the general reason. The 0.6.1
  // client changed nothing for these notes, so it kept the attack and its summary (deploy window).
  const general = { ...base, range: { range: 'short-range', status: 'pending',
    actors: [{ uid: 'xo-1', connected: true }], actionCount: 0, reason: 'automatic-progress-pending' } };
  const pendingNoReason = { ...base, range: { range: 'short-range', status: 'pending',
    actors: [{ uid: 'xo-1', connected: true }] } };
  it.each([
    [{ range: 'short-range', reason: 'aegis-maintenance-unreadable' }, pendingNoReason],
    [{ range: 'short-range', reason: 'support-state-unreadable', sourceId: 'maliades' }, general],
    [{ range: 'short-range', reason: 'support-state-unreadable', sourceId: 'pdf-escort-fighter-wing' }, general],
    [{ range: 'short-range', reason: 'support-state-unreadable', sourceId: 'aegis-fighter-wings' }, general],
    [{ range: 'short-range', reason: 'support-holder-ambiguous', roleId: 'capybara-recycler',
      holders: [{ uid: 'recycler-1', connected: true }, { uid: 'recycler-2', connected: false }] }, general],
    // 0.6.3 (#596 item 3): two Gorgoneion Captains are named now; the row that read no hold for them is replaced.
    [{ range: 'short-range', reason: 'support-holder-ambiguous', roleId: 'gorgoneion-captain',
      holders: [{ uid: 'a', connected: true }, { uid: 'b', connected: false }] }, general],
    // 0.6.3 (release security review N1; #596 item 4). The 0.6.2 client keeps the attack and its summary for each.
    [{ range: 'short-range', reason: 'escape-record-unreadable', holders: [{ uid: 'a', connected: false }] }, general],
    [{ range: 'short-range', reason: 'support-launch-unrecorded', sourceId: 'maliades' }, general],
    [{ range: 'short-range', reason: 'support-launch-unrecorded', sourceId: 'fighter-wing-bravo' }, general],
    [{ range: 'short-range', reason: 'support-custody-missing', sourceId: 'maliades' }, general],
    [{ range: 'short-range', reason: 'support-choice-mismatch', sourceId: 'boa' }, general],
    [{ range: 'short-range', reason: 'aegis-damage-unreadable' }, pendingNoReason],
    [{ range: 'short-range', reason: 'aegis-upgrades-unreadable' }, pendingNoReason],
  ] as const)('reads the range hold %j and names it on the range', (note, summary) => {
    const { onState, deliver } = listen();
    deliver(summary, note);
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'declared', rangeHold: note,
      decisionSummary: { ...summary, range: { ...summary.range, reason: note.reason } } }));
  });

  // 0.6.3 lane risk review N1: locked dice wait on the escape record the release reads, so the escape note is read for a
  // range whose dice are locked too. It relabels a locked range with no reason and stands beside an operator reason.
  it('reads an escape record that holds locked dice and names it on the range', () => {
    const { onState, deliver } = listen();
    const locked = { ...base, range: { range: 'short-range', status: 'targets-required', actors: [],
      actionCount: 1, selectedActionCount: 1 } };
    const note = { range: 'short-range', reason: 'escape-record-unreadable', holders: [{ uid: 'xo-1', connected: true }] };
    deliver(locked, note);
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ rangeHold: note,
      decisionSummary: { ...locked, range: { ...locked.range, reason: 'escape-record-unreadable' } } }));
  });

  it('keeps an absent lock holder\'s reason beside an escape record that holds locked dice', () => {
    const { onState, deliver } = listen();
    const away = { ...base, range: { range: 'short-range', status: 'targets-required',
      actors: [{ uid: 'xo-2', connected: false }], actionCount: 1, selectedActionCount: 1, reason: 'lock-holder-away' } };
    const note = { range: 'short-range', reason: 'escape-record-unreadable', holders: [{ uid: 'xo-1', connected: true }] };
    deliver(away, note);
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ rangeHold: note, decisionSummary: away }));
  });

  it.each(['no-current-executive-officer', 'lock-holder-away'])(
    'keeps the operator reason %s and still reads the support record that holds the range (R2-N2)', (reason) => {
      const { onState, deliver } = listen();
      const pending = { ...base, range: { range: 'short-range', status: 'pending',
        actors: [], actionCount: 1, reason } };
      deliver(pending, { range: 'short-range', reason: 'support-record-unreadable' });
      expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: pending,
        rangeHold: { range: 'short-range', reason: 'support-record-unreadable' } }));
    });

  it.each([
    ['a range that is no longer pending', { ...base, range: { range: 'short-range', status: 'targets-required',
      actors: [{ uid: 'xo-1', connected: true }], actionCount: 1, selectedActionCount: 1 } },
    { range: 'short-range', reason: 'aegis-maintenance-unreadable' }],
    ['another range', general, { range: 'medium-range', reason: 'aegis-maintenance-unreadable' }],
    ['an unknown support state', general, { range: 'short-range', reason: 'support-state-unreadable', sourceId: 'ram' }],
    ['an unknown shared role', general, { range: 'short-range', reason: 'support-holder-ambiguous', roleId: 'admiral',
      holders: [{ uid: 'a', connected: true }, { uid: 'b', connected: true }] }],
    // 0.6.3 (#596 item 3): the 0.6.2 row for a shared Gorgoneion Captain role read no hold; it is named now, above.
    ['an escape record with no holder', general, { range: 'short-range', reason: 'escape-record-unreadable', holders: [] }],
    ['a launch choice for an unknown source', general, { range: 'short-range', reason: 'support-launch-unrecorded',
      sourceId: 'highwall' }],
    ['custody for a source with none', general, { range: 'short-range', reason: 'support-custody-missing',
      sourceId: 'pdf-escort-fighter-wing' }],
    ['a choice for a source with none', general, { range: 'short-range', reason: 'support-choice-mismatch',
      sourceId: 'maliades' }],
    ['a shared role with one holder', general, { range: 'short-range', reason: 'support-holder-ambiguous',
      roleId: 'capybara-recycler', holders: [{ uid: 'a', connected: true }] }],
    ['a shared role with a holder that does not read', general, { range: 'short-range',
      reason: 'support-holder-ambiguous', roleId: 'capybara-recycler', holders: [{ uid: 'a', connected: true }, { uid: '' }] }],
  ] as const)('reads no range hold for %s', (_name, summary, note) => {
    const { onState, deliver } = listen();
    deliver(summary, note);
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ decisionSummary: summary }));
    expect(onState.mock.lastCall?.[0]).not.toHaveProperty('rangeHold');
  });
});

// 0.6.3 (#691 item 1): the start now stores the fuel record with every docked shuttle unfuelled. This
// client parser is unchanged since 0.6.2, so a 0.6.2 client keeps every seeded entry and reads each
// shuttle as unfuelled, exactly as it read the missing record before.
it('keeps every entry of the cycle-1 fuel seed, each unfuelled (#691)', () => {
  const seed = cycleOneShuttleFuelled(initialShuttleDockingsForRoles(serverRecommendedRoleIds(20)), undefined);
  expect(seed && Object.keys(seed).length).toBeGreaterThan(0);
  expect(sessionFrom('seeded-fuel', { ...sessionData(20), shuttleFuelled: seed }).shuttleFuelled).toEqual(seed);
});
