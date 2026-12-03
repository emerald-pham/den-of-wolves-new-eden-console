import { beforeEach, describe, expect, it, vi } from 'vitest';
import { callableRequest } from './testing/requests';
import { Timestamp } from 'firebase-admin/firestore';

const mock = vi.hoisted(() => ({
  documents: {} as Record<string, Record<string, unknown>>,
  get: vi.fn(),
  set: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  marker: undefined as Record<string, unknown> | undefined,
  orphanEvent: false,
  discardMission: undefined as Record<string, unknown> | undefined,
  discardMissionId: 'mission-1',
  discardHand: undefined as Record<string, unknown> | undefined,
  discardPointer: undefined as Record<string, unknown> | undefined,
  pointerDocuments: {} as Record<string, Record<string, unknown>>,
  discardMarker: undefined as Record<string, unknown> | undefined,
  readyMarker: undefined as Record<string, unknown> | undefined,
  discardEvent: false,
  gorgoneionCaptain: false,
  arrivalPressureState: undefined as Record<string, unknown> | undefined,
  missionOpportunities: {} as Record<string, Record<string, unknown>>,
  missionStartSnapshots: {} as Record<string, Record<string, unknown>>,
  supportViews: [] as Array<{ id: string; fields: Record<string, unknown> }>,
  shuttleDockings: [] as Array<{ shuttleId: string; shipId: string; dockedAt: string }>,
  shuttleMovements: {} as Record<string, Record<string, unknown>>,
  pdfEscortWingState: undefined as object | undefined,
  capybaraAdmitted: false,
  expansionCapybara: false,
  navigationState: {} as Record<string, unknown>,
  fleetGroups: [] as Array<{ id: string; fields: Record<string, unknown> }>,
  transactionOptions: [] as unknown[],
}));

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  Timestamp: class MockTimestamp {
    constructor(private readonly date: Date) {}
    static fromDate(value: Date) { return new MockTimestamp(value); }
    toDate() { return this.date; }
  },
  getFirestore: () => ({
    doc: (path: string) => ({ path, id: path.split('/').at(-1) }),
    collection: (path: string) => ({ path }),
    // A read-only transaction, as Firestore runs one, has no writes.
    runTransaction: async (callback: (tx: unknown) => unknown, options?: { readOnly?: boolean }) => {
      mock.transactionOptions.push(options);
      const refuseWrite = () => { throw new Error('A read-only transaction cannot write.'); };
      return callback(options?.readOnly === true ? { get: mock.get, set: refuseWrite, create: refuseWrite,
        update: refuseWrite, delete: refuseWrite } : {
        get: mock.get,
        set: mock.set,
        create: mock.create,
        update: mock.update,
        delete: mock.delete,
      });
    },
  }),
  FieldValue: { serverTimestamp: () => 'server-time', delete: () => 'delete-field' },
}));
vi.mock('node:crypto', () => ({ randomInt: vi.fn(() => 0), randomUUID: vi.fn(() => 'uuid') }));

import {
  applyGorgoneionMissionSupport,
  commitAwayMissionLifecycleCommand,
  dealPrivateInitialCards,
  discardPrivateMissionCard,
  getGorgoneionMissionSupportProjection,
  openPrivateMissionDiscards,
  readFacilitatorDropOffShips,
} from './index';
import { roleOwnedCraftManifestForSetup } from './craftOwnership';
import { missionDeck, missionDeckStateFromCards } from './missionDeck';
import { recommendedRoleIds } from './roleConfiguration';
import { activeVesselIdsForRoles } from './gameSetup';
import { initialPdfEscortWingState } from './pdfEscortWingState';
import { emptySmallShipState } from './smallShip';
import { awayMissionHandId } from './awayMissionCards';
import { organiserSitesForChart } from './starChartLookup';
import { applyAwayMissionLifecycleCommand, createAwayMissionLifecycleBootstrap, projectAwayMissionPrivateState, projectAwayMissionPublicState, type AwayMissionLifecycleCommand } from './awayMissionLifecycleAdapter';

const activeRoleIds = [...recommendedRoleIds(8)];
const activeVesselIds = [...activeVesselIdsForRoles(activeRoleIds)];
const expansionCapybaraRoleIds = [...recommendedRoleIds(19)];
const expansionCapybaraVesselIds = [...activeVesselIdsForRoles(expansionCapybaraRoleIds)];
const expansionCapybaraManifest = roleOwnedCraftManifestForSetup(expansionCapybaraRoleIds, 'expansion-capybara');
const teamPhaseEndsAt = '2099-09-28T12:00:00.000Z';
const openAirspaceEndsAt = '2099-09-28T12:15:00.000Z';
const sessionFields = {
  phase: 'active',
  currentTurn: 2,
  setupRevision: 1,
  playerCount: 8,
  chartId: 'A',
  chartSelectionLocked: true,
  expansion: 'base',
  turnLimit: 6,
  dioneEnabled: false,
  capybaraEnabled: false,
  universalArbourEnabled: false,
  wolfCultEnabled: false,
  activeRoleIds,
  activeVesselIds,
  turnPhase: {
    turn: 2,
    teamPhaseEndsAt,
    openAirspaceEndsAt,
    airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
  },
  turnState: {
    currentTurn: 2,
    maxTurn: 6,
    phase: 'coordination',
    phaseRevision: 3,
    startedAt: teamPhaseEndsAt,
    endsAt: openAirspaceEndsAt,
  },
};
const players = [
  { id: 'gm1', fields: { connected: true, role: 'gm', assignedRoleId: null, fleetGroupId: 'fleet-1' } },
  { id: 'alice', fields: { connected: true, role: 'player', assignedRoleId: 'wing-commander', fleetGroupId: 'fleet-1' } },
  { id: 'bob', fields: { connected: true, role: 'player', assignedRoleId: 'icebreaker-miner', fleetGroupId: 'fleet-1' } },
  { id: 'admiral', fields: { connected: true, role: 'player', assignedRoleId: 'admiral', fleetGroupId: 'fleet-1' } },
  { id: 'colonel', fields: { connected: true, role: 'player', assignedRoleId: 'refinery-124-pdf-colonel', fleetGroupId: 'fleet-1' } },
  { id: 'capybara', fields: {
    connected: true, role: 'player', assignedRoleId: null,
    replacementRoleId: 'capybara-small-captain', replacementStatus: null,
    activeConsoleRoleId: null, seatId: null, fleetGroupId: 'fleet-1',
  } },
];
const deck = missionDeckStateFromCards(missionDeck());
const manifest = roleOwnedCraftManifestForSetup(activeRoleIds, 'none');
const defaultOpportunity = {
  type: 'mission-opportunity',
  status: 'available',
  sessionId: 's1',
  id: 'arrival-fleet-1-A-5143',
  groupId: 'fleet-1',
  chart: 'A',
  coordinate: '5143',
  siteCode: 'L',
  sourceShipId: 'aegis',
  sourceTransitionId: 'jump-entry-1',
  sourceCycle: 2,
};

function snapshot(fields: object, path: string, exists = true) {
  const values: Record<string, unknown> = { ...fields };
  return {
    exists,
    id: path.split('/').at(-1),
    ref: { path },
    data: () => fields,
    get: (field: string) => values[field],
  };
}

function request(data: Record<string, unknown>, uid = 'gm1') {
  return callableRequest(data, uid);
}

describe('away-mission lifecycle callable export', () => {
  it('rejects unauthenticated lifecycle commands at the production endpoint', async () => {
    await expect(commitAwayMissionLifecycleCommand.run(callableRequest({
        sessionId: 's1',
        missionId: 'mission-1',
        requestId: 'unauthenticated-lifecycle',
        expectedRevision: 0,
        type: 'requestExtraCards',
        count: 1,
      }))).rejects.toMatchObject({ code: 'unauthenticated' });
  });
});

beforeEach(() => {
  mock.documents = {};
  mock.get.mockReset();
  mock.set.mockReset();
  mock.set.mockImplementation((ref: { path: string }, value: Record<string, unknown>) => {
    if (!ref.path.includes('/awayMissionHandPointers/')) return;
    const handId = ref.path.split('/').at(-1)!;
    mock.pointerDocuments[handId] = value;
  });
  mock.create.mockReset();
  mock.update.mockReset();
  mock.delete.mockReset();
  mock.update.mockImplementation((ref: { path: string }, patch: Record<string, unknown>) => {
    if (!ref.path.includes('/awayMissionHandPointers/')) return;
    const handId = ref.path.split('/').at(-1)!;
    mock.pointerDocuments[handId] = { ...(mock.pointerDocuments[handId] ?? {}), ...patch };
  });
  sessionFields.currentTurn = 2;
  delete (sessionFields as Record<string, unknown>).fleetPartitionRevision;
  (sessionFields.turnPhase as Record<string, unknown>).turn = 2;
  (sessionFields.turnState as Record<string, unknown>).currentTurn = 2;
  (sessionFields.turnState as Record<string, unknown>).phaseRevision = 3;
  sessionFields.turnState.phase = 'coordination';
  sessionFields.turnState.endsAt = openAirspaceEndsAt;
  sessionFields.turnPhase.airspace.state = 'lifted';
  mock.marker = undefined;
  mock.orphanEvent = false;
  mock.discardMission = undefined;
  mock.discardMissionId = 'mission-1';
  mock.discardHand = undefined;
  mock.discardPointer = undefined;
  mock.pointerDocuments = {};
  mock.discardMarker = undefined;
  mock.readyMarker = undefined;
  mock.discardEvent = false;
  mock.gorgoneionCaptain = false;
  mock.arrivalPressureState = undefined;
  mock.missionOpportunities = { [defaultOpportunity.id]: { ...defaultOpportunity } };
  mock.missionStartSnapshots = {};
  mock.supportViews = [];
  mock.shuttleDockings = [
    { shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'now' },
    { shuttleId: 'highwall', shipId: 'icebreaker', dockedAt: 'now' },
  ];
  mock.shuttleMovements = {};
  mock.pdfEscortWingState = undefined;
  mock.capybaraAdmitted = false;
  mock.expansionCapybara = false;
  mock.navigationState = {
    revision: 4,
    shipGalacticCoordinates: Object.fromEntries(activeVesselIds.map((vesselId) => [vesselId, '5143'])),
  };
  for (const player of players) {
    player.fields.connected = true;
    player.fields.fleetGroupId = 'fleet-1';
    if (player.id !== 'capybara') {
      delete player.fields.replacementRoleId;
      delete player.fields.replacementStatus;
      delete player.fields.activeConsoleRoleId;
      delete player.fields.seatId;
    }
    if (player.id === 'alice') player.fields.assignedRoleId = 'wing-commander';
    if (player.id === 'bob') player.fields.assignedRoleId = 'icebreaker-miner';
  }
  mock.fleetGroups = [{
    id: 'fleet-1',
    fields: { id: 'fleet-1', vesselIds: activeVesselIds, memberUids: players.map(({ id }) => id) },
  }];
  mock.get.mockImplementation(async (ref: { path: string }) => {
    if (mock.documents[ref.path]) return snapshot(mock.documents[ref.path]!, ref.path);
    if (ref.path === 'sessions/s1') return snapshot({
      ...sessionFields,
      ...(mock.expansionCapybara ? {
        expansion: 'capybara', capybaraEnabled: true, playerCount: 19,
        activeRoleIds: expansionCapybaraRoleIds, activeVesselIds: expansionCapybaraVesselIds,
      } : {}),
      ...(mock.gorgoneionCaptain ? {
        smallShipStates: {
          gorgoneion: { ...emptySmallShipState('gorgoneion', 'aegis'), dockingRevision: 1 },
        },
      } : {}),
      ...(mock.capybaraAdmitted ? {
        capybaraEnabled: true,
        smallShipStates: {
          'capybara-small': { ...emptySmallShipState('capybara-small', 'aegis'), dockingRevision: 1 },
        },
      } : {}),
      shuttleDockings: mock.shuttleDockings,
      shuttleControl: {
        starlight: {
          shuttleId: 'starlight', ownerRoleId: 'wing-commander',
          ownerUid: 'alice', holderUid: 'alice', revision: 0,
        },
        highwall: {
          shuttleId: 'highwall', ownerRoleId: 'icebreaker-miner',
          ownerUid: 'bob', holderUid: 'bob', revision: 0,
        },
        ...(mock.expansionCapybara ? {
          boa: { shuttleId: 'boa', ownerRoleId: 'capybara-recycler',
            ownerUid: 'capybara', holderUid: 'capybara', revision: 1 },
        } : {}),
      },
      retainedShuttles: {},
    }, ref.path);
    if (ref.path === 'sessions/s1/players') {
      return { exists: true, docs: players.map(({ id, fields }) => snapshot(fields, `sessions/s1/players/${id}`)) };
    }
    if (ref.path === 'sessions/s1/gorgoneionMissionSupportViews') {
      return {
        exists: true,
        docs: mock.supportViews.map(({ id, fields }) =>
          snapshot(fields, `sessions/s1/gorgoneionMissionSupportViews/${id}`)),
      };
    }
    if (ref.path === 'sessions/s1/fleetGroups') {
      return {
        exists: true,
        docs: mock.fleetGroups.map(({ id, fields }) => snapshot(
          fields,
          `sessions/s1/fleetGroups/${id}`,
        )),
      };
    }
    const fleetGroupMatch = ref.path.match(/^sessions\/s1\/fleetGroups\/([^/]+)$/);
    if (fleetGroupMatch) {
      const group = mock.fleetGroups.find(({ id }) => id === fleetGroupMatch[1]);
      return snapshot(group?.fields ?? {}, ref.path, group !== undefined);
    }
    const player = players.find(({ id }) => ref.path === `sessions/s1/players/${id}`);
    if (player) return snapshot(player.fields, ref.path);
    if (ref.path === 'sessions/s1/gmInstances/bridge') {
      const now = new Date();
      return snapshot({ uid: 'gm1', connected: true, claimedAt: Timestamp.fromDate(now), lastSeenAt: Timestamp.fromDate(now) }, ref.path);
    }
    if (ref.path === 'sessions/s1/craftOwnership/manifest') return snapshot(
      mock.expansionCapybara ? expansionCapybaraManifest :
        mock.capybaraAdmitted ? { ...manifest, vesselMode: 'base-capybara' } : manifest,
      ref.path,
    );
    if (ref.path === 'sessions/s1/serverState/missionDeck') return snapshot(deck, ref.path);
    if (ref.path === 'sessions/s1/serverState/navigation') return snapshot(mock.navigationState, ref.path);
    if (ref.path === 'sessions/s1/serverState/pdfEscortWing') {
      return snapshot(mock.pdfEscortWingState ?? {}, ref.path, mock.pdfEscortWingState !== undefined);
    }
    if (ref.path.startsWith('sessions/s1/shuttleDepartures/')) {
      const shuttleId = ref.path.split('/').at(-1)!;
      const movement = mock.shuttleMovements[shuttleId];
      return snapshot(movement ?? {}, ref.path, movement !== undefined);
    }
    if (ref.path.startsWith('sessions/s1/missionOpportunities/')) {
      const opportunityId = ref.path.split('/').at(-1)!;
      const opportunity = mock.missionOpportunities[opportunityId];
      return snapshot(opportunity ?? {}, ref.path, opportunity !== undefined);
    }
    if (ref.path.startsWith('sessions/s1/missionStartSnapshots/')) {
      const opportunityId = ref.path.split('/').at(-1)!;
      const start = mock.missionStartSnapshots[opportunityId];
      return snapshot(start ?? {}, ref.path, start !== undefined);
    }
    if (ref.path === 'sessions/s1/serverState/wolfArrivalPressure/groups/fleet-1') {
      return snapshot(
        mock.arrivalPressureState ?? {},
        ref.path,
        mock.arrivalPressureState !== undefined,
      );
    }
    if (ref.path === 'sessions/s1/commandReceipts/deal-1' && mock.marker) return snapshot(mock.marker, ref.path);
    if (ref.path === 'sessions/s1/events/mission-cards-dealt-deal-1' && mock.orphanEvent) {
      return snapshot({ type: 'mission-cards-dealt' }, ref.path);
    }
    if (ref.path === 'sessions/s1/commandReceipts/discard-1' && mock.discardMarker) {
      return snapshot(mock.discardMarker, ref.path);
    }
    if (ref.path === 'sessions/s1/commandReceipts/ready-1' && mock.readyMarker) {
      return snapshot(mock.readyMarker, ref.path);
    }
    if (ref.path === 'sessions/s1/events/mission-card-discarded-discard-1' && mock.discardEvent) {
      return snapshot({ type: 'mission-card-discarded' }, ref.path);
    }
    if (ref.path === `sessions/s1/serverState/awayMissions/instances/${mock.discardMissionId}` && mock.discardMission) {
      return snapshot(mock.discardMission, ref.path);
    }
    if (ref.path === 'sessions/s1/awayMissionHands/m9_mission-1u5_alice' && mock.discardHand) {
      return snapshot(mock.discardHand, ref.path);
    }
    if (ref.path === 'sessions/s1/awayMissionHandPointers/m9_mission-1u5_alice' && mock.discardPointer) {
      return snapshot(mock.discardPointer, ref.path);
    }
    if (ref.path.startsWith('sessions/s1/awayMissionHandPointers/')) {
      const handId = ref.path.split('/').at(-1)!;
      const pointer = mock.pointerDocuments[handId];
      return snapshot(pointer ?? {}, ref.path, pointer !== undefined);
    }
    if (ref.path.includes('/serverState/awayMissions/instances/')) return snapshot({}, ref.path, false);
    return snapshot({}, ref.path, false);
  });
});

describe('Gorgoneion mission-support callable exports', () => {
  it('exposes the private projection and atomic apply endpoints with shared receipts', async () => {
    mock.gorgoneionCaptain = true;
    const captain = players.find(({ id }) => id === 'bob')!;
    Object.assign(captain.fields, {
      replacementRoleId: 'gorgoneion-captain', replacementStatus: null,
      activeConsoleRoleId: null, seatId: null,
    });

    const projection = await getGorgoneionMissionSupportProjection.run(request({ sessionId: 's1' }, 'bob'));
    expect(projection).toMatchObject({
      status: 'available', sessionId: 's1', actorUid: 'bob', hostShipId: 'aegis',
      dockingRevision: 1, dealtCount: 0,
    });
    expect(projection.cardIds).toHaveLength(5);
    expect(mock.set).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/gorgoneionMissionSupportViews/bob' }),
      expect.objectContaining({ actorUid: 'bob', cardIds: projection.cardIds }),
    );

    const reply = await applyGorgoneionMissionSupport.run(request({
      sessionId: 's1', requestId: 'support-export', actorUid: 'bob',
      hostShipId: projection.hostShipId, dockingRevision: projection.dockingRevision,
      dealtCount: 0, cardIds: projection.cardIds,
      topCardIds: [projection.cardIds[0], projection.cardIds[2], projection.cardIds[4]],
      bottomCardIds: [projection.cardIds[1], projection.cardIds[3]],
    }, 'bob'));
    expect(reply).toEqual({
      status: 'committed', sessionId: 's1', requestId: 'support-export', cardCount: 5,
    });
    expect(mock.create).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/commandReceipts/support-export' }),
      expect.objectContaining({
        fingerprint: expect.objectContaining({ action: 'gorgoneion-mission-support', actorUid: 'bob' }),
        result: reply,
      }),
    );
  });
});

describe('discardPrivateMissionCard', () => {
  const command = {
    sessionId: 's1', requestId: 'discard-1', expectedSetupRevision: 1,
    missionId: 'mission-1', cardId: 'A♥',
  };

  beforeEach(() => {
    mock.discardMission = {
      schemaVersion: 1,
      missionId: 'mission-1',
      participantSnapshots: [{ uid: 'alice', roleId: 'wing-commander' }],
      handIds: ['m9_mission-1u5_alice'],
      phase: 'discarding',
      discardedParticipantUids: [],
      discardedCardIds: [],
      revision: 0,
    };
    mock.discardHand = {
      type: 'away-mission-hand', sessionId: 's1', handId: 'm9_mission-1u5_alice',
      missionId: 'mission-1', participantUid: 'alice', cardId: 'A♥', rank: 'A', suit: 'hearts', value: 10,
    };
    mock.discardPointer = {
      type: 'away-mission-hand-pointer', sessionId: 's1', participantUid: 'alice',
      missionId: 'mission-1', handId: 'm9_mission-1u5_alice', phase: 'discarding',
      revision: 1, discarded: false,
    };
  });

  it('rejects a malformed lifecycle record at the legacy discard endpoint without desynchronizing projections', async () => {
    mock.discardMission = { ...mock.discardMission, lifecycleRecord: { schemaVersion: 1 } };
    await expect(discardPrivateMissionCard.run(request(command, 'alice'))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
  });

  it('consumes exactly one owned card without returning card identity or content', async () => {
    await expect(discardPrivateMissionCard.run(request(command, 'alice'))).resolves.toEqual({
      status: 'committed', sessionId: 's1', requestId: 'discard-1',
      missionId: 'mission-1', expectedSetupRevision: 1,
    });
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/awayMissionHands/m9_mission-1u5_alice' }),
      expect.objectContaining({ discarded: true, discardedAt: 'server-time' }),
    );
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/serverState/awayMissions/instances/mission-1' }),
      expect.objectContaining({
        discardedParticipantUids: ['alice'], discardedCardIds: ['A♥'], revision: 1,
      }),
    );
    const eventWrite = mock.set.mock.calls.find(([ref]) => ref.path === 'sessions/s1/events/mission-card-discarded-discard-1');
    expect(eventWrite?.[1]).not.toHaveProperty('cardId');
    expect(eventWrite?.[1]).not.toHaveProperty('participantUid');
    expect(mock.get).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/awayMissionHandPointers/m9_mission-1u5_alice' }),
    );
  });

  it('replays the same request without consuming a second card', async () => {
    const first = await discardPrivateMissionCard.run(request(command, 'alice'));
    const markerWrite = mock.set.mock.calls.find(([ref]) => ref.path === 'sessions/s1/commandReceipts/discard-1');
    mock.discardMarker = markerWrite?.[1];
    mock.set.mockClear();
    mock.update.mockClear();
    await expect(discardPrivateMissionCard.run(request(command, 'alice'))).resolves.toMatchObject({ status: 'replayed' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(first).toMatchObject({ status: 'committed' });
  });

  it('rejects a non-participant before private state can be changed', async () => {
    await expect(discardPrivateMissionCard.run(request(command, 'bob'))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('returns a stale result without consuming a card after the setup revision changes', async () => {
    const staleCommand = { ...command, expectedSetupRevision: 0 };
    await expect(discardPrivateMissionCard.run(request(staleCommand, 'alice'))).resolves.toEqual({
      status: 'stale', sessionId: 's1', requestId: 'discard-1', missionId: 'mission-1',
      expectedSetupRevision: 0, currentSetupRevision: 1,
    });
    expect(mock.update).not.toHaveBeenCalled();
    const markerWrite = mock.set.mock.calls.find(([ref]) => ref.path === 'sessions/s1/commandReceipts/discard-1');
    expect(markerWrite?.[1]).not.toHaveProperty('cardId');
  });

  it('keeps the mission in discarding until every recorded participant has discarded', async () => {
    mock.discardMission = {
      ...mock.discardMission,
      participantSnapshots: [
        { uid: 'alice', roleId: 'wing-commander' },
        { uid: 'bob', roleId: 'icebreaker-miner' },
      ],
      handIds: ['m9_mission-1u5_alice', 'm9_mission-1u3_bob'],
    };
    await expect(discardPrivateMissionCard.run(request(command, 'alice'))).resolves.toMatchObject({ status: 'committed' });
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/serverState/awayMissions/instances/mission-1' }),
      expect.objectContaining({ phase: 'discarding', discardedParticipantUids: ['alice'] }),
    );
  });

  it('rejects a previously discarded card and an assignment-ready mission', async () => {
    mock.discardHand = { ...mock.discardHand, discarded: true };
    await expect(discardPrivateMissionCard.run(request(command, 'alice'))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.update).not.toHaveBeenCalled();

    mock.discardHand = { ...mock.discardHand, discarded: undefined };
    mock.discardMission = { ...mock.discardMission, phase: 'assignment-ready' };
    await expect(discardPrivateMissionCard.run({ ...request(command, 'alice'), data: command })).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('replays a mission card discard receipt as release 0.5.86 stored it', async () => {
    // Stored by release 0.5.86 (main 55e142ace) through the command-receipt module (#483 spec review 2, a4).
    const committed = {
      status: 'committed', sessionId: 's1', requestId: 'discard-0586', missionId: 'mission-1',
      expectedSetupRevision: 1,
    };
    const receiptPath = 'sessions/s1/commandReceipts/discard-0586';
    const eventPath = 'sessions/s1/events/mission-card-discarded-discard-0586';
    const release0586 = {
      [eventPath]: { type: 'mission-card-discarded', createdAt: 'server-time' },
      [receiptPath]: {
        fingerprint: {
          action: 'discard-private-mission-card', sessionId: 's1', requestId: 'discard-0586', actorUid: 'alice',
          instanceId: null, expectedRevision: 1, payload: { missionId: 'mission-1', cardId: 'A♥' },
        },
        result: committed,
        createdAt: 'server-time',
      },
    };
    const release0586Updates = [
      {
        path: 'sessions/s1/awayMissionHands/m9_mission-1u5_alice',
        fields: { discarded: true, discardedAt: 'server-time' },
      },
      {
        path: 'sessions/s1/serverState/awayMissions/instances/mission-1',
        fields: {
          phase: 'assignment-ready', discardedParticipantUids: ['alice'], discardedCardIds: ['A♥'], revision: 1,
          updatedAt: 'server-time',
        },
      },
      {
        path: 'sessions/s1/awayMissionHandPointers/m9_mission-1u5_alice',
        fields: { phase: 'assignment-ready', revision: 1, discarded: true, updatedAt: 'server-time' },
      },
    ];
    const writes = (fn: typeof mock.set) =>
      fn.mock.calls.map(([ref, fields]) => ({ path: (ref as { path: string }).path, fields }));
    const replayCommand = request({ ...command, requestId: 'discard-0586' }, 'alice');

    // The branch writes the same receipt and event, and the same private updates, 0.5.86 wrote.
    await expect(discardPrivateMissionCard.run(replayCommand)).resolves.toEqual(committed);
    expect(Object.fromEntries(writes(mock.set).map(({ path, fields }) => [path, fields]))).toEqual(release0586);
    expect(mock.create).not.toHaveBeenCalled();
    expect(writes(mock.update)).toEqual(release0586Updates);

    // From the state 0.5.86's commit left and its own stored documents, the identical request replays without writing.
    mock.discardMission = { ...mock.discardMission, ...release0586Updates[1]!.fields };
    mock.discardHand = { ...mock.discardHand, ...release0586Updates[0]!.fields };
    mock.discardPointer = { ...mock.discardPointer, ...release0586Updates[2]!.fields };
    mock.documents = structuredClone(release0586);
    mock.set.mockClear();
    mock.create.mockClear();
    mock.update.mockClear();
    mock.delete.mockClear();
    await expect(discardPrivateMissionCard.run(replayCommand)).resolves.toEqual({ ...committed, status: 'replayed' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.delete).not.toHaveBeenCalled();
  });
});

describe('openPrivateMissionDiscards', () => {
  it('requires the explicit awaiting-card-selection phase and updates private pointers', async () => {
    mock.discardMission = {
      schemaVersion: 1,
      missionId: 'mission-1',
      phase: 'awaiting-card-selection',
      revision: 0,
      participantSnapshots: [
        { uid: 'alice', roleId: 'wing-commander' },
        { uid: 'bob', roleId: 'icebreaker-miner' },
      ],
      handIds: ['m9_mission-1u5_alice', 'm9_mission-1u3_bob'],
      groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L', sourceCycle: 2,
      missionLeaderUid: 'alice', missionLeaderRoleId: 'wing-commander',
    };
    mock.pointerDocuments = {
      'm9_mission-1u5_alice': {
        type: 'away-mission-hand-pointer', sessionId: 's1', participantUid: 'alice',
        missionId: 'mission-1', handId: 'm9_mission-1u5_alice',
        groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L', sourceCycle: 2,
        participantCount: 2, missionLeaderUid: 'alice', missionLeaderRoleId: 'wing-commander',
      },
      'm9_mission-1u3_bob': {
        type: 'away-mission-hand-pointer', sessionId: 's1', participantUid: 'bob',
        missionId: 'mission-1', handId: 'm9_mission-1u3_bob',
        groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L', sourceCycle: 2,
        participantCount: 2, missionLeaderUid: 'alice', missionLeaderRoleId: 'wing-commander',
      },
    };
    await expect(openPrivateMissionDiscards.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'ready-1',
      expectedSetupRevision: 1, missionId: 'mission-1',
    }))).resolves.toEqual({
      status: 'committed', sessionId: 's1', requestId: 'ready-1', missionId: 'mission-1',
      participantCount: 2, expectedSetupRevision: 1,
    });
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/serverState/awayMissions/instances/mission-1' }),
      expect.objectContaining({ phase: 'discarding', revision: 1 }),
    );
    expect(mock.update.mock.calls.filter(([ref]) => ref.path.includes('/awayMissionHandPointers/'))).toHaveLength(2);
    expect(mock.update.mock.calls.map(([ref]) => ref.path)).toEqual(expect.arrayContaining([
      'sessions/s1/awayMissionHandPointers/m9_mission-1u5_alice',
      'sessions/s1/awayMissionHandPointers/m9_mission-1u3_bob',
    ]));
    expect(mock.pointerDocuments['m9_mission-1u5_alice']).toMatchObject({
      phase: 'discarding', revision: 1, discarded: false,
      groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L', sourceCycle: 2,
      participantCount: 2, missionLeaderUid: 'alice', missionLeaderRoleId: 'wing-commander',
    });
    expect(mock.pointerDocuments['m9_mission-1u3_bob']).toMatchObject({
      phase: 'discarding', revision: 1, discarded: false,
      groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L', sourceCycle: 2,
      participantCount: 2, missionLeaderUid: 'alice', missionLeaderRoleId: 'wing-commander',
    });
  });

  it('fails closed when a legacy mission has no explicit selection phase', async () => {
    mock.discardMission = {
      schemaVersion: 1,
      missionId: 'mission-1',
      participantSnapshots: [{ uid: 'alice', roleId: 'wing-commander' }],
      handIds: ['m9_mission-1u5_alice'],
    };
    await expect(openPrivateMissionDiscards.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'ready-legacy',
      expectedSetupRevision: 1, missionId: 'mission-1',
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('replays a stale readiness receipt with its zero participant count', async () => {
    mock.discardMission = {
      schemaVersion: 1,
      missionId: 'mission-1',
      phase: 'awaiting-card-selection',
      revision: 0,
      participantSnapshots: [{ uid: 'alice', roleId: 'wing-commander' }],
      handIds: ['m9_mission-1u5_alice'],
    };
    const command = {
      sessionId: 's1', instanceId: 'bridge', requestId: 'ready-1',
      expectedSetupRevision: 0, missionId: 'mission-1',
    };
    await expect(openPrivateMissionDiscards.run(request(command))).resolves.toMatchObject({
      status: 'stale', participantCount: 0, currentSetupRevision: 1,
    });
    const markerWrite = mock.set.mock.calls.find(([ref]) => ref.path === 'sessions/s1/commandReceipts/ready-1');
    mock.readyMarker = markerWrite?.[1];
    mock.set.mockClear();
    mock.update.mockClear();
    await expect(openPrivateMissionDiscards.run(request(command))).resolves.toMatchObject({
      status: 'replayed', participantCount: 0, currentSetupRevision: 1,
    });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });
});

describe('dealPrivateInitialCards', () => {
  const command = {
    sessionId: 's1', instanceId: 'bridge', requestId: 'deal-1',
    expectedSetupRevision: 1, expectedPhaseRevision: 3, expectedCycle: 2,
    opportunityId: defaultOpportunity.id, groupId: 'fleet-1', chart: 'A',
    coordinate: '5143', sourceCycle: 2, missionLeaderUid: 'alice',
    participantUids: ['alice', 'bob'],
  };

  it('rejects a team-selected Mission Leader who is outside the source-bound participant roster', async () => {
    await expect(dealPrivateInitialCards.run(request({
      ...command,
      opportunityId: 'arrival-fleet-1-A-5143',
      groupId: 'fleet-1',
      chart: 'A',
      coordinate: '5143',
      sourceCycle: 2,
      expectedPhaseRevision: 3,
      expectedCycle: 2,
      participantUids: ['alice'],
      missionLeaderUid: 'bob',
    }))).rejects.toBeDefined();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('deals one card per selected eligible participant and never includes cards in the reply', async () => {
    mock.pdfEscortWingState = {
      ...initialPdfEscortWingState(), revision: 1, attackId: 'attack-1', attackCycle: 1,
      fighters: 0, launched: true, losses: 4,
    };
    await expect(dealPrivateInitialCards.run(request(command))).resolves.toEqual({
      status: 'committed', sessionId: 's1', requestId: 'deal-1',
      opportunityId: defaultOpportunity.id, snapshotId: defaultOpportunity.id,
      missionId: `mission-${defaultOpportunity.id}`, groupId: 'fleet-1',
      coordinate: '5143', sourceCycle: 2, participantCount: 2,
      missionLeaderUid: 'alice', expectedSetupRevision: 1,
      expectedPhaseRevision: 3, expectedCycle: 2,
    });
    const handWrites = mock.set.mock.calls.filter(([ref]) => ref.path.includes('/awayMissionHands/'));
    expect(handWrites).toHaveLength(2);
    expect(handWrites.map(([, value]) => value.cardId)).toEqual(['A♥', '4♥']);
    expect(mock.set.mock.calls.some(([ref, value]) =>
      ref.path === `sessions/s1/serverState/awayMissions/instances/mission-${defaultOpportunity.id}` &&
      value.phase === 'awaiting-card-selection' && value.revision === 0 &&
      Array.isArray(value.discardedParticipantUids) && value.discardedParticipantUids.length === 0,
    )).toBe(true);
    expect(mock.set.mock.calls.filter(([ref]) => ref.path.includes('/awayMissionHandPointers/'))).toHaveLength(2);
    expect(mock.set.mock.calls.some(([ref, value]) =>
      ref.path === 'sessions/s1/events/mission-cards-dealt-deal-1' &&
      Object.prototype.hasOwnProperty.call(value, 'cardId'))).toBe(false);
    const startWrite = mock.create.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/missionStartSnapshots/${defaultOpportunity.id}`);
    expect(startWrite?.[1]).toMatchObject({
      type: 'away-mission-start-snapshot', sessionId: 's1',
      opportunityId: defaultOpportunity.id, missionId: `mission-${defaultOpportunity.id}`,
      groupId: 'fleet-1', chart: 'A', coordinate: '5143', sourceCycle: 2,
      missionLeader: { uid: 'alice', roleId: 'wing-commander' },
      source: { assumptionId: 'PC04-A1', ruleId: 'new-location-mission-with-team-selected-leader' },
      inputs: {
        expectedSetupRevision: 1, expectedPhaseRevision: 3, expectedCycle: 2,
        availableCarrierCraftIds: ['starlight', 'highwall'],
        missionLeaderUid: 'alice',
        participantSnapshots: expect.arrayContaining([
          { uid: 'alice', roleId: 'wing-commander' },
          { uid: 'bob', roleId: 'icebreaker-miner' },
        ]),
      },
      modifiers: [], outcome: 'started',
      stateDelta: { missionSnapshotCreated: true, participantHandCount: 2, participantPointerCount: 2 },
      revisions: { setup: 1, phase: { cycle: 2, phase: 'coordination', revision: 3 } },
      replay: { status: 'committed', requestId: 'deal-1' },
      recovery: { duplicateStart: expect.any(String) },
    });
    expect(startWrite?.[1].inputs).not.toHaveProperty('participantSnapshots.0.craftIds');
    expect(startWrite?.[1].inputs?.participantSnapshots).toEqual([
      { uid: 'alice', roleId: 'wing-commander' },
      { uid: 'bob', roleId: 'icebreaker-miner' },
    ]);
    const missionWrite = mock.set.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/serverState/awayMissions/instances/mission-${defaultOpportunity.id}`);
    expect(missionWrite?.[1]).toMatchObject({
      availableCarrierCraftIds: ['starlight', 'highwall'],
      participantSnapshots: [
        { uid: 'alice', roleId: 'wing-commander' },
        { uid: 'bob', roleId: 'icebreaker-miner' },
      ],
    });
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/serverState/missionDeck' }),
      expect.objectContaining({ dealtCount: 2 }),
    );
  });

  it('seeds reconnect lifecycle and isolated own-hand projections atomically with the first deal', async () => {
    await dealPrivateInitialCards.run(request(command));
    const mission = mock.set.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/serverState/awayMissions/instances/mission-${defaultOpportunity.id}`)?.[1];
    expect(mission?.lifecycleRecord).toMatchObject({
      revision: 0, status: 'active', overrun: false,
      lifecycle: { phase: 'awaiting-card-selection', leaderUid: 'alice' },
    });
    const hands = mock.set.mock.calls.filter(([ref]) => ref.path.includes('/awayMissionHands/'));
    expect(hands.map(([, hand]) => hand.lifecyclePrivateState?.participantUid)).toEqual(['alice', 'bob']);
    expect(hands.map(([, hand]) => hand.discarded)).toEqual([false, false]);
    expect(hands.map(([, hand]) => hand.lifecyclePrivateState?.cards.map((card: { id: string }) => card.id)))
      .toEqual([['A♥'], ['4♥']]);
    const pointers = mock.set.mock.calls.filter(([ref]) => ref.path.includes('/awayMissionHandPointers/'));
    expect(pointers.map(([, pointer]) => pointer.lifecyclePublicState?.revision)).toEqual([0, 0]);
    expect(pointers.map(([, pointer]) => pointer.lifecyclePublicState?.phase))
      .toEqual(['awaiting-card-selection', 'awaiting-card-selection']);
    expect(JSON.stringify(pointers.map(([, pointer]) => pointer.lifecyclePublicState)))
      .not.toMatch(/A♥|4♥|cardId|value/);
    expect(mission?.lifecycleRecord?.participantCrafts).toEqual(mission?.participantCrafts);
    expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({ path: 'sessions/s1' }),
      expect.objectContaining({ missionCraftCommitments: {
        starlight: { missionId: mission.missionId, sourceCycle: 2 },
        highwall: { missionId: mission.missionId, sourceCycle: 2 },
      } }));
  });

  it('admits a current base Capybara Captain and snapshots its participant craft separately from carriers', async () => {
    mock.capybaraAdmitted = true;
    mock.pdfEscortWingState = {
      ...initialPdfEscortWingState(), revision: 1, attackId: 'attack-1', attackCycle: 1,
      fighters: 0, launched: true, losses: 4,
    };
    const capybaraCommand = {
      sessionId: 's1', instanceId: 'bridge', requestId: 'deal-capybara',
      expectedSetupRevision: 1, expectedPhaseRevision: 3, expectedCycle: 2,
      opportunityId: defaultOpportunity.id, groupId: 'fleet-1', chart: 'A',
      coordinate: '5143', sourceCycle: 2, missionLeaderUid: 'alice',
      participantUids: ['alice', 'bob', 'capybara'],
    };

    await expect(dealPrivateInitialCards.run(request(capybaraCommand))).resolves.toMatchObject({
      status: 'committed', participantCount: 3, missionLeaderUid: 'alice',
    });
    const missionWrite = mock.set.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/serverState/awayMissions/instances/mission-${defaultOpportunity.id}`);
    const startWrite = mock.create.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/missionStartSnapshots/${defaultOpportunity.id}`);
    expect(missionWrite?.[1]).toMatchObject({
      availableCarrierCraftIds: ['starlight', 'highwall'],
      participantCrafts: [
        { participantUid: 'alice', craftIds: ['starlight'] },
        { participantUid: 'bob', craftIds: ['highwall'] },
        { participantUid: 'capybara', craftIds: ['capybara-small'] },
      ],
    });
    expect(startWrite?.[1].inputs).toMatchObject({
      availableCarrierCraftIds: ['starlight', 'highwall'],
      participantCrafts: [
        { participantUid: 'alice', craftIds: ['starlight'] },
        { participantUid: 'bob', craftIds: ['highwall'] },
        { participantUid: 'capybara', craftIds: ['capybara-small'] },
      ],
    });
  });

  function seedBoaRecyclerAt(coordinate: string): void {
    mock.expansionCapybara = true;
    const boaPlayer = players.find(({ id }) => id === 'capybara')!;
    Object.assign(boaPlayer.fields, {
      assignedRoleId: 'capybara-recycler', replacementRoleId: null, replacementStatus: null,
      activeConsoleRoleId: 'capybara-recycler', seatId: 'capybara-recycler',
    });
    mock.fleetGroups[0]!.fields.vesselIds = expansionCapybaraVesselIds;
    mock.navigationState = {
      revision: 5,
      shipGalacticCoordinates: Object.fromEntries(expansionCapybaraVesselIds.map((vesselId) => [vesselId, coordinate])),
    };
    mock.shuttleDockings.push({ shuttleId: 'boa', shipId: 'capybara', dockedAt: 'now' });
  }

  function boaChoice(opportunityId: string, coordinate: string, siteCode: string, taskId: string) {
    return {
      type: 'boa-mission-reclamation-choice', schemaVersion: 1, status: 'selected', sessionId: 's1',
      opportunityId, groupId: 'fleet-1', chart: 'A', coordinate, siteCode, sourceCycle: 2,
      actorRoleId: 'capybara-recycler', actorUid: 'capybara', opportunityTaskId: taskId, controlRevision: 1,
      requestId: 'boa-choice-1', revision: 1,
    };
  }

  it('binds a pre-deal Boa mission-card choice and records the rounded-up halved difficulty privately', async () => {
    const asteroidCoordinate = Object.entries(organiserSitesForChart('A'))
      .find(([, site]) => site.code === 'A')?.[0];
    if (!asteroidCoordinate) throw new Error('Expected a chart A lichen asteroid location.');
    const asteroidOpportunityId = `arrival-fleet-1-A-${asteroidCoordinate}`;
    mock.missionOpportunities = {
      [asteroidOpportunityId]: {
        ...defaultOpportunity, id: asteroidOpportunityId, coordinate: asteroidCoordinate, siteCode: 'A',
      },
    };
    seedBoaRecyclerAt(asteroidCoordinate);
    mock.documents[`sessions/s1/boaMissionReclamationChoices/${asteroidOpportunityId}`] =
      boaChoice(asteroidOpportunityId, asteroidCoordinate, 'A', 'A-1');
    const capybaraCommand = {
      sessionId: 's1', instanceId: 'bridge', requestId: 'deal-boa',
      expectedSetupRevision: 1, expectedPhaseRevision: 3, expectedCycle: 2,
      opportunityId: asteroidOpportunityId, groupId: 'fleet-1', chart: 'A',
      coordinate: asteroidCoordinate, sourceCycle: 2, missionLeaderUid: 'alice',
      participantUids: ['alice', 'bob', 'capybara'],
    };

    await expect(dealPrivateInitialCards.run(request(capybaraCommand))).resolves.toMatchObject({
      status: 'committed', participantCount: 3, missionLeaderUid: 'alice',
    });
    const missionWrite = mock.set.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/serverState/awayMissions/instances/mission-${asteroidOpportunityId}`);
    const startWrite = mock.create.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/missionStartSnapshots/${asteroidOpportunityId}`);
    expect(missionWrite?.[1]).toMatchObject({
      participantCrafts: expect.arrayContaining([{ participantUid: 'capybara', craftIds: ['boa'] }]),
      lifecycleRecord: { boaReclamation: { actorUid: 'capybara', opportunityId: 'A-1' } },
    });
    expect(startWrite?.[1]).toMatchObject({
      modifiers: [expect.stringContaining('Boa reclamation A-1')],
      boaReclamation: expect.objectContaining({
        status: 'applied', actorUid: 'capybara', missionCardOpportunityId: 'A-1',
        rounding: 'up', printedDifficulty: 17, effectiveDifficulty: 9,
      }),
    });
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: `sessions/s1/boaMissionReclamationChoices/${asteroidOpportunityId}` }),
      expect.objectContaining({ status: 'consumed', missionId: `mission-${asteroidOpportunityId}` }),
    );
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1' }),
      expect.objectContaining({ [`boaReclamationPending.${asteroidOpportunityId}`]: 'delete-field' }),
    );
  });

  it('deals an ordinary mission without a Boa modifier when no Boa choice exists', async () => {
    seedBoaRecyclerAt('5143');
    await expect(dealPrivateInitialCards.run(request({
      ...command, requestId: 'deal-boa-unchosen', participantUids: ['alice', 'bob', 'capybara'],
    }))).resolves.toMatchObject({ status: 'committed' });
    const missionWrite = mock.set.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/serverState/awayMissions/instances/mission-${defaultOpportunity.id}`);
    expect(missionWrite?.[1]?.lifecycleRecord).not.toHaveProperty('boaReclamation');
  });

  it.each([
    ['its selecting player is absent from the mission roster', ['alice', 'bob'], 1, 'recycler-not-on-mission'],
    ['Boa control changed after the choice', ['alice', 'bob', 'capybara'], 0, 'boa-control-changed'],
  ] as const)('lets a Boa choice lapse without blocking the deal when %s', async (_label, participantUids, controlRevision, reason) => {
    seedBoaRecyclerAt('5143');
    mock.documents[`sessions/s1/boaMissionReclamationChoices/${defaultOpportunity.id}`] = {
      ...boaChoice(defaultOpportunity.id, '5143', 'L', 'L-1'), controlRevision,
    };

    await expect(dealPrivateInitialCards.run(request({
      ...command, requestId: 'deal-boa-lapsed', participantUids: [...participantUids],
    }))).resolves.toMatchObject({ status: 'committed' });
    const missionWrite = mock.set.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/serverState/awayMissions/instances/mission-${defaultOpportunity.id}`);
    expect(missionWrite?.[1]?.lifecycleRecord).not.toHaveProperty('boaReclamation');
    const startWrite = mock.create.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/missionStartSnapshots/${defaultOpportunity.id}`);
    expect(startWrite?.[1]).toMatchObject({
      modifiers: [expect.stringContaining('Boa reclamation L-1 lapsed')],
      boaReclamation: {
        status: 'lapsed', reason, actorUid: 'capybara', missionCardOpportunityId: 'L-1', choiceRevision: 1,
      },
    });
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: `sessions/s1/boaMissionReclamationChoices/${defaultOpportunity.id}` }),
      expect.objectContaining({
        status: 'lapsed', lapseReason: reason, lapsedCycle: 2, missionId: `mission-${defaultOpportunity.id}`,
      }),
    );
  });

  it.each([
    ['its location binding no longer matches the opportunity', { groupId: 'fleet-9' }],
    ['it is no longer a selected choice', { status: 'consumed' }],
  ] as const)('lapses a well-formed Boa choice whose %s instead of blocking the deal', async (_label, change) => {
    seedBoaRecyclerAt('5143');
    mock.documents[`sessions/s1/boaMissionReclamationChoices/${defaultOpportunity.id}`] = {
      ...boaChoice(defaultOpportunity.id, '5143', 'L', 'L-1'), ...change,
    };
    await expect(dealPrivateInitialCards.run(request({
      ...command, requestId: 'deal-boa-mismatch', participantUids: ['alice', 'bob', 'capybara'],
    }))).resolves.toMatchObject({ status: 'committed' });
    const missionWrite = mock.set.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/serverState/awayMissions/instances/mission-${defaultOpportunity.id}`);
    expect(missionWrite?.[1]?.lifecycleRecord).not.toHaveProperty('boaReclamation');
    const startWrite = mock.create.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/missionStartSnapshots/${defaultOpportunity.id}`);
    expect(startWrite?.[1]).toMatchObject({
      boaReclamation: { status: 'lapsed', reason: 'location-changed', missionCardOpportunityId: 'L-1' },
    });
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: `sessions/s1/boaMissionReclamationChoices/${defaultOpportunity.id}` }),
      expect.objectContaining({ status: 'lapsed', lapseReason: 'location-changed' }),
    );
  });

  it('rejects a malformed stored Boa choice before dealing', async () => {
    seedBoaRecyclerAt('5143');
    mock.documents[`sessions/s1/boaMissionReclamationChoices/${defaultOpportunity.id}`] = {
      ...boaChoice(defaultOpportunity.id, '5143', 'L', 'L-99'),
    };
    await expect(dealPrivateInitialCards.run(request({
      ...command, requestId: 'deal-boa-malformed', participantUids: ['alice', 'bob', 'capybara'],
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.create).not.toHaveBeenCalled();
  });

  it('clears private Gorgoneion projections in the same committed card-deal transaction', async () => {
    mock.supportViews = [
      { id: 'captain-a', fields: { cardIds: ['A♥', '4♥', '5♥', '6♥', '7♥'] } },
      { id: 'captain-b', fields: { cardIds: ['8♥', '9♥', '10♥', 'J♥', 'Q♥'] } },
    ];

    await dealPrivateInitialCards.run(request(command));

    expect(mock.delete).toHaveBeenCalledTimes(2);
    expect(mock.delete).toHaveBeenCalledWith(expect.objectContaining({
      path: 'sessions/s1/gorgoneionMissionSupportViews/captain-a',
    }));
    expect(mock.delete).toHaveBeenCalledWith(expect.objectContaining({
      path: 'sessions/s1/gorgoneionMissionSupportViews/captain-b',
    }));
  });

  it('keeps the exact start group and leader projection through opening private discards', async () => {
    mock.pdfEscortWingState = {
      ...initialPdfEscortWingState(), revision: 1, attackId: 'attack-1', attackCycle: 1,
      fighters: 0, launched: true, losses: 4,
    };
    const missionId = `mission-${defaultOpportunity.id}`;
    await dealPrivateInitialCards.run(request(command));
    const missionWrite = mock.set.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/serverState/awayMissions/instances/${missionId}`);
    expect(missionWrite).toBeDefined();
    mock.discardMission = missionWrite?.[1];
    mock.discardMissionId = missionId;
    mock.update.mockClear();

    await expect(openPrivateMissionDiscards.run(request({
      sessionId: 's1', instanceId: 'bridge', requestId: 'ready-after-start',
      expectedSetupRevision: 1, missionId,
    }))).resolves.toMatchObject({ status: 'committed', missionId, participantCount: 2 });

    const pointerUpdates = mock.update.mock.calls.filter(([ref]) => ref.path.includes('/awayMissionHandPointers/'));
    expect(pointerUpdates).toHaveLength(2);
    expect(Object.values(mock.pointerDocuments)).toHaveLength(2);
    for (const pointer of Object.values(mock.pointerDocuments)) {
      expect(pointer).toMatchObject({
        groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L', sourceCycle: 2,
        participantCount: 2, missionLeaderUid: 'alice', missionLeaderRoleId: 'wing-commander',
        phase: 'discarding', revision: 1,
      });
    }
  });

  it('keeps a seeded mission on its original roster when legacy discard controls resume in the next Team phase', async () => {
    const missionId = `mission-${defaultOpportunity.id}`;
    await dealPrivateInitialCards.run(request(command));
    mock.discardMission = mock.set.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/serverState/awayMissions/instances/${missionId}`)?.[1];
    mock.discardMissionId = missionId;
    sessionFields.currentTurn = 3;
    sessionFields.turnPhase.turn = 3;
    sessionFields.turnState.currentTurn = 3;
    sessionFields.turnState.phase = 'team';
    sessionFields.turnState.endsAt = teamPhaseEndsAt;
    sessionFields.turnPhase.airspace.state = 'restricted';
    mock.update.mockClear();
    await expect(openPrivateMissionDiscards.run(request({ sessionId: 's1', instanceId: 'bridge',
      requestId: 'open-overrun', expectedSetupRevision: 1, missionId })))
      .resolves.toMatchObject({ status: 'committed', missionId });
    expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({
      path: `sessions/s1/serverState/awayMissions/instances/${missionId}` }),
      expect.objectContaining({ overrun: true, lifecycleRecord: expect.objectContaining({ sourceCycle: 2, overrun: true }) }));
    expect(Object.values(mock.pointerDocuments).every(pointer =>
      (pointer.lifecyclePublicState as Record<string, unknown>).overrun === true)).toBe(true);
  });

  it('replays the same request without writing a second hand', async () => {
    const first = await dealPrivateInitialCards.run(request(command));
    const markerWrite = mock.set.mock.calls.find(([ref]) => ref.path === 'sessions/s1/commandReceipts/deal-1');
    mock.marker = markerWrite?.[1];
    const startWrite = mock.create.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/missionStartSnapshots/${defaultOpportunity.id}`);
    mock.missionStartSnapshots[defaultOpportunity.id] = startWrite?.[1] as Record<string, unknown>;
    mock.set.mockClear();
    mock.create.mockClear();
    mock.update.mockClear();
    await expect(dealPrivateInitialCards.run(request(command))).resolves.toMatchObject({ status: 'replayed' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(first).toMatchObject({ status: 'committed' });
  });

  it('deals from the server-owned deck order, ignoring a forged order, and replays without leaking the remaining deck', async () => {
    const forged = {
      deckOrder: ['K♣', 'Q♣'], cardIds: ['K♣', 'Q♣'], dealtCount: 20,
      missionDeck: { order: ['K♣', 'Q♣'], dealtCount: 20 },
    };
    const committed = await dealPrivateInitialCards.run(request({ ...command, ...forged }));
    expect(committed).toMatchObject({ status: 'committed', participantCount: 2 });
    expect(JSON.stringify(committed)).not.toMatch(/[♥♦♣]/u);
    const handWrites = mock.set.mock.calls.filter(([ref]) => ref.path.includes('/awayMissionHands/'));
    expect(handWrites.map(([, value]) => value.cardId)).toEqual(['A♥', '4♥']);
    expect(mock.update).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'sessions/s1/serverState/missionDeck' }),
      expect.objectContaining({ dealtCount: 2 }),
    );
    const nextUndrawnCard = deck.order[2]!;
    const nonServerWrites = [...mock.set.mock.calls, ...mock.create.mock.calls, ...mock.update.mock.calls]
      .filter(([ref]) => !ref.path.includes('/serverState/'));
    expect(nonServerWrites.length).toBeGreaterThan(0);
    expect(nonServerWrites.some(([, value]) => JSON.stringify(value).includes(nextUndrawnCard))).toBe(false);

    mock.marker = mock.set.mock.calls.find(([ref]) => ref.path === 'sessions/s1/commandReceipts/deal-1')?.[1];
    mock.missionStartSnapshots[defaultOpportunity.id] = mock.create.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/missionStartSnapshots/${defaultOpportunity.id}`)?.[1] as Record<string, unknown>;
    mock.set.mockClear();
    mock.create.mockClear();
    mock.update.mockClear();
    await expect(dealPrivateInitialCards.run(request({ ...command, deckOrder: ['J♣'], dealtCount: 0 })))
      .resolves.toEqual({ ...committed, status: 'replayed' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('blocks the group while an L/M base is operational without consuming cards', async () => {
    mock.arrivalPressureState = {
      type: 'wolf-base-arrival-pressure-state', groupId: 'fleet-1', chart: 'A', revision: 1,
      entries: [{
        type: 'wolf-base-arrival-pressure', status: 'operational',
        groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L',
        sourceShipId: 'aegis', sourceTransitionId: 'jump-entry-1', cycle: 2, revision: 1,
        attackStatus: 'scheduled', arrivalTiming: 'immediate',
        minimumBattleStations: 1, minimumOtherShipDamage: 20,
        missionAccess: 'blockedWhileWolfBaseOperational',
        recurringUntil: ['baseDestroyed', 'jumpAway'],
      }],
    };
    await expect(dealPrivateInitialCards.run(request(command))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: expect.stringMatching(/blocked while the Wolf base is operational/i),
    });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it.each(['stale-pointer', 'missing-group', 'non-member', 'disconnected'] as const)(
    'rejects %s fleet-group authority without consuming mission cards',
    async (scenario) => {
      if (scenario === 'stale-pointer') players[1]!.fields.fleetGroupId = 'fleet-2';
      if (scenario === 'missing-group') mock.fleetGroups = [];
      if (scenario === 'non-member') {
        mock.fleetGroups[0]!.fields.memberUids = ['gm1', 'bob'];
      }
      if (scenario === 'disconnected') players[1]!.fields.connected = false;
      await expect(dealPrivateInitialCards.run(request(command))).rejects.toMatchObject({
        code: 'failed-precondition',
      });
      expect(mock.set).not.toHaveBeenCalled();
      expect(mock.create).not.toHaveBeenCalled();
      expect(mock.update).not.toHaveBeenCalled();
    },
  );

  it('rejects pressure whose L/M code does not match the locked chart coordinate', async () => {
    mock.arrivalPressureState = {
      type: 'wolf-base-arrival-pressure-state', groupId: 'fleet-1', chart: 'A', revision: 1,
      entries: [{
        type: 'wolf-base-arrival-pressure', status: 'operational',
        groupId: 'fleet-1', chart: 'A', coordinate: '9997', siteCode: 'L',
        sourceShipId: 'aegis', sourceTransitionId: 'jump-forged', cycle: 2, revision: 1,
        attackStatus: 'scheduled', arrivalTiming: 'immediate',
        minimumBattleStations: 1, minimumOtherShipDamage: 20,
        missionAccess: 'blockedWhileWolfBaseOperational',
        recurringUntil: ['baseDestroyed', 'jumpAway'],
      }],
    };
    await expect(dealPrivateInitialCards.run(request(command))).rejects.toMatchObject({
      code: 'failed-precondition', details: { commandError: 'malformed-input' },
    });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('rejects an opportunity whose source cycle does not match the selected arrival', async () => {
    await expect(dealPrivateInitialCards.run(request({ ...command, sourceCycle: 1 })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('rejects a missing arrival opportunity and a roster without current carriage', async () => {
    mock.missionOpportunities = {};
    await expect(dealPrivateInitialCards.run(request(command)))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();

    mock.missionOpportunities = { [defaultOpportunity.id]: { ...defaultOpportunity } };
    mock.shuttleDockings = [];
    mock.pdfEscortWingState = {
      ...initialPdfEscortWingState(), revision: 1, attackId: 'attack-1', attackCycle: 1,
      fighters: 0, launched: true, losses: 4,
    };
    await expect(dealPrivateInitialCards.run(request({
      ...command, participantUids: ['admiral'], missionLeaderUid: 'admiral',
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('allows a connected same-group teammate to join as Mission Leader when a current shuttle carries the roster', async () => {
    mock.pdfEscortWingState = {
      ...initialPdfEscortWingState(), revision: 1, attackId: 'attack-1', attackCycle: 1,
      fighters: 0, launched: true, losses: 4,
    };
    await expect(dealPrivateInitialCards.run(request({
      ...command,
      participantUids: ['alice', 'admiral'],
      missionLeaderUid: 'admiral',
    }))).resolves.toMatchObject({
      status: 'committed', participantCount: 2, missionLeaderUid: 'admiral',
    });
    const startWrite = mock.create.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/missionStartSnapshots/${defaultOpportunity.id}`);
    expect(startWrite?.[1]).toMatchObject({
      inputs: {
        availableCarrierCraftIds: ['starlight', 'highwall'],
        participantSnapshots: expect.arrayContaining([
          { uid: 'admiral', roleId: 'admiral' },
        ]),
        missionLeaderUid: 'admiral',
      },
    });
  });

  it.each([
    ['no current eligible docking', () => { mock.shuttleDockings = []; }],
    ['a pending shuttle transit', () => {
      mock.shuttleDockings = [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'now' }];
      mock.shuttleMovements.starlight = { status: 'in-transit', shuttleId: 'starlight' };
    }],
    ['an eligible craft parked outside the opportunity group', () => {
      mock.shuttleDockings = [{ shuttleId: 'starlight', shipId: 'dione', dockedAt: 'now' }];
      const group = mock.fleetGroups[0]!;
      const fleetOneVessels = (group.fields.vesselIds as string[]).filter((shipId) => shipId !== 'dione');
      const fleetOneMembers = (group.fields.memberUids as string[]).filter((uid) => uid !== 'admiral');
      group.fields.vesselIds = fleetOneVessels;
      group.fields.memberUids = fleetOneMembers;
      players.find(({ id }) => id === 'admiral')!.fields.fleetGroupId = 'fleet-2';
      mock.fleetGroups.push({
        id: 'fleet-2', fields: { id: 'fleet-2', vesselIds: ['dione'], memberUids: ['admiral'] },
      });
    }],
    ['an eligible host away from the source coordinate', () => {
      mock.shuttleDockings = [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'now' }];
      mock.navigationState.shipGalacticCoordinates = Object.fromEntries(
        activeVesselIds.map((vesselId) => [vesselId, vesselId === 'aegis' ? '9997' : '5143']),
      );
    }],
  ] as const)('rejects a mission when it has %s', async (_label, arrange) => {
    mock.pdfEscortWingState = {
      ...initialPdfEscortWingState(), revision: 1, attackId: 'attack-1', attackCycle: 1,
      fighters: 0, launched: true, losses: 4,
    };
    arrange();
    await expect(dealPrivateInitialCards.run(request(command))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('rejects a depleted PDF Wing as the only available carrier', async () => {
    mock.shuttleDockings = [];
    mock.pdfEscortWingState = {
      ...initialPdfEscortWingState(), revision: 1, attackId: 'attack-1', attackCycle: 1,
      fighters: 0, launched: true, losses: 4,
    };
    await expect(dealPrivateInitialCards.run(request({
      ...command, participantUids: ['colonel'], missionLeaderUid: 'colonel',
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('uses a live PDF Escort Wing at its printed group location as a carrier for a team-chosen roster', async () => {
    mock.shuttleDockings = [];
    mock.pdfEscortWingState = initialPdfEscortWingState();
    await expect(dealPrivateInitialCards.run(request({
      ...command,
      participantUids: ['admiral', 'colonel'],
      missionLeaderUid: 'admiral',
    }))).resolves.toMatchObject({ status: 'committed', participantCount: 2, missionLeaderUid: 'admiral' });
    const startWrite = mock.create.mock.calls.find(([ref]) =>
      ref.path === `sessions/s1/missionStartSnapshots/${defaultOpportunity.id}`);
    expect(startWrite?.[1]).toMatchObject({
      inputs: {
        availableCarrierCraftIds: ['pdf-escort-fighter-wing'],
        participantSnapshots: expect.arrayContaining([
          { uid: 'admiral', roleId: 'admiral' },
          { uid: 'colonel', roleId: 'refinery-124-pdf-colonel' },
        ]),
      },
    });
  });

  it('does not treat a surviving PDF Escort Wing outside the opportunity group as current carriage', async () => {
    mock.shuttleDockings = [];
    mock.pdfEscortWingState = initialPdfEscortWingState();
    const group = mock.fleetGroups[0]!;
    group.fields.vesselIds = (group.fields.vesselIds as string[]).filter((shipId) => shipId !== 'refinery-124');
    group.fields.memberUids = (group.fields.memberUids as string[]).filter((uid) => uid !== 'colonel');
    players.find(({ id }) => id === 'colonel')!.fields.fleetGroupId = 'fleet-2';
    mock.fleetGroups.push({
      id: 'fleet-2', fields: { id: 'fleet-2', vesselIds: ['refinery-124'], memberUids: ['colonel'] },
    });
    await expect(dealPrivateInitialCards.run(request({
      ...command, participantUids: ['admiral'], missionLeaderUid: 'admiral',
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('does not let an earlier J/K cycle opportunity start after a later leave-and-return opportunity exists', async () => {
    const prior = {
      ...defaultOpportunity,
      id: 'arrival-fleet-1-A-8378-cycle-2', coordinate: '8378', siteCode: 'J',
      sourceShipId: 'aegis', sourceTransitionId: 'jump-entry-2', sourceCycle: 2,
    };
    const current = {
      ...prior,
      id: 'arrival-fleet-1-A-8378-cycle-3', sourceTransitionId: 'jump-entry-3', sourceCycle: 3,
    };
    mock.missionOpportunities = { [prior.id]: prior, [current.id]: current };
    mock.navigationState.shipGalacticCoordinates = Object.fromEntries(
      activeVesselIds.map((vesselId) => [vesselId, '8378']),
    );
    sessionFields.currentTurn = 3;
    (sessionFields.turnPhase as Record<string, unknown>).turn = 3;
    (sessionFields.turnState as Record<string, unknown>).currentTurn = 3;
    (sessionFields.turnState as Record<string, unknown>).phaseRevision = 4;
    await expect(dealPrivateInitialCards.run(request({
      ...command,
      opportunityId: prior.id, coordinate: '8378', sourceCycle: 2,
      expectedCycle: 3, expectedPhaseRevision: 4,
    }))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  // #620 risk review 7 (coordinator ruling): a merged lineage gets exactly what
  // an unsplit fleet would, whatever group number survives and whenever a
  // partition was confirmed.
  it('refuses a second mission at a site a part absorbed into this group already started (#620, D7-S2)', async () => {
    mock.fleetGroups[0]!.fields.mergedGroupIds = ['fleet-2'];
    mock.missionStartSnapshots['arrival-fleet-2-A-5143'] = { type: 'away-mission-start-snapshot' };
    await expect(dealPrivateInitialCards.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('refuses a site the parent fleet had played before this part split off (#620, D7R-N1)', async () => {
    mock.fleetGroups[0]!.fields.inheritedMissionStartIds = ['arrival-fleet-3-A-5143'];
    mock.missionStartSnapshots['arrival-fleet-3-A-5143'] = { type: 'away-mission-start-snapshot' };
    await expect(dealPrivateInitialCards.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('deals a site that only a group outside this lineage started (#620, D7-S2)', async () => {
    mock.fleetGroups[0]!.fields.mergedGroupIds = ['fleet-2'];
    mock.missionStartSnapshots['arrival-fleet-3-A-5143'] = { type: 'away-mission-start-snapshot' };
    await expect(dealPrivateInitialCards.run(request(command))).resolves.toMatchObject({ status: 'committed' });
  });

  describe('one Unstable Star attempt per cycle across a merged lineage (#620, D7-S1)', () => {
    const older = {
      ...defaultOpportunity,
      id: 'arrival-fleet-1-A-8378-cycle-3', coordinate: '8378', siteCode: 'J',
      sourceShipId: 'aegis', sourceTransitionId: 'jump-entry-3', sourceCycle: 3,
    };
    const atCycle4 = () => {
      mock.fleetGroups[0]!.fields.mergedGroupIds = ['fleet-2'];
      mock.missionOpportunities = { [older.id]: older };
      mock.navigationState.shipGalacticCoordinates = Object.fromEntries(
        activeVesselIds.map((vesselId) => [vesselId, '8378']),
      );
      sessionFields.currentTurn = 4;
      (sessionFields.turnPhase as Record<string, unknown>).turn = 4;
      (sessionFields.turnState as Record<string, unknown>).currentTurn = 4;
      (sessionFields.turnState as Record<string, unknown>).phaseRevision = 4;
    };
    const dealOlder = () => dealPrivateInitialCards.run(request({
      ...command, opportunityId: older.id, coordinate: '8378', sourceCycle: 3,
      expectedCycle: 4, expectedPhaseRevision: 4,
    }));

    it('refuses an older arrival once an absorbed part attempted the site this cycle (P2a)', async () => {
      atCycle4();
      mock.missionStartSnapshots['arrival-fleet-2-A-8378-cycle-4'] = { type: 'away-mission-start-snapshot' };
      await expect(dealOlder()).rejects.toMatchObject({ code: 'failed-precondition' });
      expect(mock.create).not.toHaveBeenCalled();
      expect(mock.update).not.toHaveBeenCalled();
    });

    it('refuses an arrival an absorbed part already attempted in the same cycle', async () => {
      atCycle4();
      mock.missionStartSnapshots['arrival-fleet-2-A-8378-cycle-3'] = { type: 'away-mission-start-snapshot' };
      await expect(dealOlder()).rejects.toMatchObject({ code: 'failed-precondition' });
      expect(mock.create).not.toHaveBeenCalled();
    });

    it('deals an older arrival when the absorbed part attempted the site only in an earlier cycle', async () => {
      atCycle4();
      mock.missionStartSnapshots['arrival-fleet-2-A-8378-cycle-2'] = { type: 'away-mission-start-snapshot' };
      await expect(dealOlder()).resolves.toMatchObject({ status: 'committed' });
    });
  });

  it('returns a stale revision receipt without starting a mission or dealing cards', async () => {
    await expect(dealPrivateInitialCards.run(request({ ...command, expectedPhaseRevision: 2 })))
      .resolves.toMatchObject({
        status: 'stale', expectedPhaseRevision: 2, currentPhaseRevision: 3,
      });
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.set.mock.calls.map(([ref]) => ref.path)).toEqual(['sessions/s1/commandReceipts/deal-1']);
  });

  it('does not overwrite an opportunity that already has an immutable start snapshot', async () => {
    mock.missionStartSnapshots[defaultOpportunity.id] = { type: 'away-mission-start-snapshot' };
    await expect(dealPrivateInitialCards.run(request({ ...command, requestId: 'duplicate-start' })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('allows the group after its recorded Wolf base was left', async () => {
    mock.arrivalPressureState = {
      type: 'wolf-base-arrival-pressure-state', groupId: 'fleet-1', chart: 'A', revision: 2,
      entries: [{
        type: 'wolf-base-arrival-pressure', status: 'departed', endedBy: 'jumpAway',
        groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L',
        sourceShipId: 'aegis', sourceTransitionId: 'jump-entry-1', cycle: 2, revision: 2,
        attackStatus: 'scheduled', arrivalTiming: 'immediate',
        minimumBattleStations: 1, minimumOtherShipDamage: 20,
        missionAccess: 'blockedWhileWolfBaseOperational',
        recurringUntil: ['baseDestroyed', 'jumpAway'],
      }],
    };
    await expect(dealPrivateInitialCards.run(request(command))).resolves.toMatchObject({
      status: 'committed', participantCount: 2,
    });
  });

  it('rejects a non-facilitator before private state can be read or written', async () => {
    await expect(dealPrivateInitialCards.run(request(command, 'alice'))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
  });

  it('rejects an orphaned public event without writing a hand or advancing the deck', async () => {
    mock.orphanEvent = true;
    await expect(dealPrivateInitialCards.run(request(command))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('keeps overlapping missions for the same participant on distinct pointers', async () => {
    const first = {
      ...command, requestId: 'deal-m1', participantUids: ['alice'],
    };
    const second = {
      ...command, requestId: 'deal-m2', opportunityId: 'arrival-fleet-1-A-8378-cycle-2',
      coordinate: '8378', sourceCycle: 2, participantUids: ['alice'],
    };
    mock.missionOpportunities[second.opportunityId] = {
      type: 'mission-opportunity', status: 'available', sessionId: 's1',
      id: second.opportunityId, groupId: 'fleet-1', chart: 'A', coordinate: '8378',
      siteCode: 'J', sourceShipId: 'aegis', sourceTransitionId: 'jump-entry-2', sourceCycle: 2,
    };
    await expect(dealPrivateInitialCards.run(request(first))).resolves.toMatchObject({
      missionId: `mission-${first.opportunityId}`,
    });
    mock.navigationState.shipGalacticCoordinates = Object.fromEntries(
      activeVesselIds.map((vesselId) => [vesselId, '8378']),
    );
    await expect(dealPrivateInitialCards.run(request(second))).resolves.toMatchObject({
      missionId: `mission-${second.opportunityId}`,
    });
    const pointerPaths = mock.set.mock.calls
      .filter(([ref]) => ref.path.includes('/awayMissionHandPointers/'))
      .map(([ref]) => ref.path);
    expect(pointerPaths).toEqual(expect.arrayContaining([
      `sessions/s1/awayMissionHandPointers/m${`mission-${first.opportunityId}`.length}_mission-${first.opportunityId}u5_alice`,
      `sessions/s1/awayMissionHandPointers/m${`mission-${second.opportunityId}`.length}_mission-${second.opportunityId}u5_alice`,
    ]));
    expect(new Set(pointerPaths).size).toBe(2);
  });
});


describe('production mission exploration application', () => {
  function seedResolvedExploration(aliceUid = 'alice') {
    const missionId = 'mission-arrival-exploration';
    const opportunityId = 'arrival-exploration';
    const allCards = missionDeck();
    const prefix = ['A♥', '4♥', '10♦', 'A♦'];
    const deckState = missionDeckStateFromCards([
      ...prefix.map(id => allCards.find(card => card.id === id)!),
      ...allCards.filter(card => !prefix.includes(card.id)),
    ]);
    const participants = [{ uid: aliceUid, roleId: 'wing-commander' }, { uid: 'bob', roleId: 'icebreaker-miner' }];
    const participantCrafts = [{ participantUid: aliceUid, craftIds: ['starlight'] }, { participantUid: 'bob', craftIds: ['highwall'] }];
    const bootstrap = createAwayMissionLifecycleBootstrap({ sessionId: 's1', groupId: 'fleet-1', sourceCycle: 2,
      participantCrafts, lifecycle: { missionId, siteCode: 'D', leaderUid: aliceUid, participants,
        availableCarrierCraftIds: ['starlight', 'highwall'], deckState, dealtCount: 2,
        initialCards: [{ participantUid: aliceUid, cardId: 'A♥' }, { participantUid: 'bob', cardId: '4♥' }] } });
    if (!bootstrap) throw new Error('Invalid exploration bootstrap fixture');
    let record = bootstrap.record;
    const advance = (uid: string, command: Record<string, unknown>) => {
      const result = applyAwayMissionLifecycleCommand(record,
        { ...command, requestId: `fixture-${record.revision}`, expectedRevision: record.revision } as AwayMissionLifecycleCommand,
        { actorUid: uid, isActiveGm: uid === 'gm1', teamPhase: false, currentCycle: 2,
          legalDropOffShipIds: ['aegis'], randomIndex: () => 0, secretD6Rolls: {} });
      if (!result.record) throw new Error(`Invalid fixture transition ${command.type}`);
      record = result.record;
    };
    advance('bob', { type: 'requestExtraCards', count: 1 });
    advance(aliceUid, { type: 'requestExtraCards', count: 1 });
    advance(aliceUid, { type: 'distributeExtraCard', participantUid: 'bob', opportunityId: 'D-3' });
    advance(aliceUid, { type: 'distributeExtraCard', participantUid: aliceUid, opportunityId: 'D-3' });
    advance('gm1', { type: 'openDiscards' });
    advance(aliceUid, { type: 'discardCard', cardId: 'A♥' });
    advance('bob', { type: 'discardCard', cardId: '4♥' });
    advance(aliceUid, { type: 'assignCards', placements: [{ cardId: 'A♦', opportunityId: 'D-3' }] });
    advance('bob', { type: 'assignCards', placements: [{ cardId: '10♦', opportunityId: 'D-3' }] });
    advance('gm1', { type: 'addFacilitatorCards' });
    advance('gm1', { type: 'resolve' });
    expect(record.rewards?.find(reward => reward.opportunityId === 'D-3')?.effects).toContainEqual(
      { kind: 'exploreStarSystems', amount: 2, scope: 'any', allowedCodes: null });
    mock.discardMissionId = missionId;
    mock.discardMission = { schemaVersion: 1, missionId, requestId: 'start-exploration', actorUid: 'gm1',
      groupId: 'fleet-1', opportunityId, chart: 'A', coordinate: '1234', siteCode: 'D', sourceCycle: 2,
      missionLeaderUid: aliceUid, missionLeaderRoleId: 'wing-commander', participantSnapshots: participants,
      participantCrafts, availableCarrierCraftIds: ['starlight', 'highwall'],
      handIds: participants.map(({ uid }) => awayMissionHandId(missionId, uid)), cardIds: prefix.slice(0, 2),
      dealtFrom: 0, dealtThrough: 2, phase: record.lifecycle.phase, revision: record.revision,
      status: record.status, overrun: record.overrun, lifecycleRecord: record,
      discardedParticipantUids: record.lifecycle.discardedParticipantUids, discardedCardIds: record.lifecycle.discardedCardIds };
    mock.missionStartSnapshots[opportunityId] = { type: 'away-mission-start-snapshot', schemaVersion: 1,
      sessionId: 's1', missionId, requestId: 'start-exploration', opportunityId, groupId: 'fleet-1',
      chart: 'A', coordinate: '1234', siteCode: 'D', sourceCycle: 2,
      missionLeader: { uid: aliceUid, roleId: 'wing-commander' },
      stateDelta: { missionDeckDealtCountBefore: 0, missionDeckDealtCountAfter: 2 },
      revisions: { missionDeck: { before: 0, after: 2 } },
      inputs: { participantSnapshots: participants, participantCrafts,
        availableCarrierCraftIds: ['starlight', 'highwall'], missionLeaderUid: aliceUid } };
    mock.documents['sessions/s1/serverState/missionDeck'] = { ...deckState, dealtCount: record.lifecycle.dealtCount };
    for (const [index, participant] of participants.entries()) {
      const handId = awayMissionHandId(missionId, participant.uid);
      const card = allCards.find(({ id }) => id === prefix[index])!;
      mock.documents[`sessions/s1/awayMissionHands/${handId}`] = { type: 'away-mission-hand', sessionId: 's1',
        missionId, handId, participantUid: participant.uid, cardId: card.id, rank: card.rank, suit: card.suit,
        value: card.value, phase: projectAwayMissionPrivateState(record, participant.uid)!.phase, revision: record.revision, discarded: true,
        lifecyclePrivateState: projectAwayMissionPrivateState(record, participant.uid) };
      mock.pointerDocuments[handId] = { type: 'away-mission-hand-pointer', sessionId: 's1', missionId, handId,
        participantUid: participant.uid, groupId: 'fleet-1', chart: 'A', coordinate: '1234', siteCode: 'D', sourceCycle: 2,
        participantCount: 2, missionLeaderUid: aliceUid, missionLeaderRoleId: 'wing-commander',
        phase: projectAwayMissionPublicState(record, participant.uid)!.phase, revision: record.revision, discarded: true,
        lifecyclePublicState: projectAwayMissionPublicState(record, participant.uid) };
    }
    mock.set.mockClear(); mock.update.mockClear(); mock.create.mockClear();
    return request({ sessionId: 's1', missionId, instanceId: 'bridge', type: 'exploreSystems',
      requestId: 'reveal-exploration', expectedRevision: record.revision, opportunityId: 'D-3',
      targetCoordinates: ['4454', '5143'] });
  }

  it('publishes only the immutable participant discovery audience without moving any ship', async () => {
    const command = seedResolvedExploration();
    await expect(commitAwayMissionLifecycleCommand.run(command)).resolves.toMatchObject({ status: 'committed' });
    const write = mock.set.mock.calls.find(([ref]) => ref.path === 'sessions/s1/serverState/navigation')?.[1];
    expect(write).toMatchObject({ revision: 5, shipGalacticCoordinates: mock.navigationState.shipGalacticCoordinates,
      missionExploredCoordinatesByUid: { alice: ['4454', '5143'], bob: ['4454', '5143'] } });
    expect(write.missionExploredCoordinatesByUid).not.toHaveProperty('admiral');
    expect(mock.create).toHaveBeenCalledWith(expect.objectContaining({ path:
      'sessions/s1/serverState/missionExploration/receipts/mission-arrival-exploration-D-3' }), expect.any(Object));
  });

  it.each(['__proto__', 'constructor', 'toString'])('preserves a valid reserved-name participant UID %s as an own discovery entry', async uid => {
    await expect(commitAwayMissionLifecycleCommand.run(seedResolvedExploration(uid)))
      .resolves.toMatchObject({ status: 'committed' });
    const write = mock.set.mock.calls.find(([ref]) => ref.path === 'sessions/s1/serverState/navigation')?.[1];
    expect(Object.hasOwn(write.missionExploredCoordinatesByUid, uid)).toBe(true);
    expect(write.missionExploredCoordinatesByUid[uid]).toEqual(['4454', '5143']);
    expect(Object.getPrototypeOf(write.missionExploredCoordinatesByUid)).toBe(Object.prototype);
  });

  it.each(['missing-vessel', 'wrong-player-pointer'])('fails closed before any reveal writes for %s authority', async kind => {
    const command = seedResolvedExploration();
    if (kind === 'missing-vessel') mock.fleetGroups[0]!.fields.vesselIds = activeVesselIds.slice(1);
    else players.find(({ id }) => id === 'bob')!.fields.fleetGroupId = 'fleet-2';
    await expect(commitAwayMissionLifecycleCommand.run(command)).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled(); expect(mock.update).not.toHaveBeenCalled(); expect(mock.create).not.toHaveBeenCalled();
  });

  describe('mission reward drop-off to a ship that reached New Eden (#594)', () => {
    // The resolved exploration fixture, its reveal applied, waiting at 5143 beside the whole fleet group.
    async function resolvedMissionAwaitingDropOff() {
      const reveal = seedResolvedExploration();
      await expect(commitAwayMissionLifecycleCommand.run(reveal)).resolves.toMatchObject({ status: 'committed' });
      const missionWrite = mock.update.mock.calls.find(([ref]) =>
        ref.path === `sessions/s1/serverState/awayMissions/instances/${mock.discardMissionId}`)?.[1];
      mock.discardMission = { ...mock.discardMission, ...missionWrite, coordinate: '5143' };
      mock.missionStartSnapshots['arrival-exploration']!.coordinate = '5143';
      for (const pointer of Object.values(mock.pointerDocuments)) pointer.coordinate = '5143';
      for (const [ref, patch] of mock.update.mock.calls as [{ path: string }, Record<string, unknown>][]) {
        if (ref.path.includes('/awayMissionHands/')) mock.documents[ref.path] = { ...mock.documents[ref.path], ...patch };
      }
      mock.update.mockClear(); mock.set.mockClear(); mock.create.mockClear();
      return request({ sessionId: 's1', missionId: mock.discardMissionId, type: 'dropOff', shipId: 'aegis',
        requestId: 'drop-off-aegis', expectedRevision: (missionWrite as { revision: number }).revision }, 'alice');
    }

    it('delivers the rewards to a ship still in play', async () => {
      const dropOff = await resolvedMissionAwaitingDropOff();
      await expect(commitAwayMissionLifecycleCommand.run(dropOff)).resolves.toMatchObject({ status: 'committed' });
      expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({ path: 'sessions/s1' }),
        expect.objectContaining({ 'shipResources.aegis': expect.any(Object) }));
    });

    it('leaves the drop-off ship\'s action revision unchanged when the rewards change none of its resources (#623)', async () => {
      // This fixture's rewards are exploration only: the delivery rewrites the
      // ship's inventory with its current values, which must not stale a consent.
      const dropOff = await resolvedMissionAwaitingDropOff();
      mock.documents['sessions/s1'] = { ...sessionFields, vesselActionRevisions: { aegis: 4, icebreaker: 9 } };
      await expect(commitAwayMissionLifecycleCommand.run(dropOff)).resolves.toMatchObject({ status: 'committed' });
      const delivery = (mock.update.mock.calls as [{ path: string }, Record<string, unknown>][])
        .find(([ref, patch]) => ref.path === 'sessions/s1' && 'shipResources.aegis' in patch)?.[1];
      expect(delivery).toBeDefined();
      expect(Object.keys(delivery!).filter(key => key.startsWith('vesselActionRevisions'))).toEqual([]);
    });

    it.each(['ring', 'nebula'] as const)(
      'refuses a pending delivery to a ship that reached New Eden by the %s, naming why, with no writes', async (via) => {
        const dropOff = await resolvedMissionAwaitingDropOff();
        mock.documents['sessions/s1'] = { ...sessionFields,
          shipActionClosures: { aegis: { reason: 'reached-new-eden', via, cycle: 2 } } };
        await expect(commitAwayMissionLifecycleCommand.run(dropOff)).rejects.toMatchObject({
          code: 'failed-precondition', message: expect.stringMatching(/reached New Eden/) });
        expect(mock.update).not.toHaveBeenCalled();
        expect(mock.set).not.toHaveBeenCalled();
        expect(mock.create).not.toHaveBeenCalled();
      },
    );

    // #598: the leader's only legal ship (AEGIS) reached New Eden, so the facilitator finishes the mission.
    const inPlayShipId = activeVesselIds.find((shipId) => shipId !== 'aegis')!;
    const facilitatorDropOff = (dropOff: ReturnType<typeof request>, shipId: string, uid = 'gm1') => request({
      sessionId: 's1', missionId: mock.discardMissionId, instanceId: 'bridge', type: 'facilitatorDropOff', shipId,
      requestId: `facilitator-drop-off-${shipId}`, expectedRevision: (dropOff.data as { expectedRevision: number }).expectedRevision,
    }, uid);
    const arriveAegis = (via: 'ring' | 'nebula') => {
      mock.documents['sessions/s1'] = { ...sessionFields,
        shipActionClosures: { aegis: { reason: 'reached-new-eden', via, cycle: 2 } } };
    };

    it.each(['ring', 'nebula'] as const)(
      'lets the facilitator deliver to a ship in play when the leader\'s only drop-off ship reached New Eden by the %s (#598)',
      async (via) => {
        const dropOff = await resolvedMissionAwaitingDropOff();
        arriveAegis(via);
        await expect(commitAwayMissionLifecycleCommand.run(facilitatorDropOff(dropOff, inPlayShipId)))
          .resolves.toMatchObject({ status: 'committed', publicState: { status: 'complete',
            custody: { status: 'dropped-off', holderUid: 'alice', shipId: inPlayShipId } } });
        expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({ path: 'sessions/s1' }),
          expect.objectContaining({ [`shipResources.${inPlayShipId}`]: expect.any(Object) }));
        expect(mock.create).toHaveBeenCalledWith(expect.objectContaining({ path: expect.stringContaining('/events/') }),
          expect.objectContaining({ commandType: 'facilitatorDropOff' }));
      },
    );

    it('refuses a facilitator delivery while the leader still has a drop-off ship in play (#598)', async () => {
      const dropOff = await resolvedMissionAwaitingDropOff();
      await expect(commitAwayMissionLifecycleCommand.run(facilitatorDropOff(dropOff, inPlayShipId)))
        .rejects.toMatchObject({ code: 'failed-precondition' });
      expect(mock.update).not.toHaveBeenCalled();
      expect(mock.set).not.toHaveBeenCalled();
      expect(mock.create).not.toHaveBeenCalled();
    });

    it('refuses a facilitator delivery to a ship that reached New Eden (#598)', async () => {
      const dropOff = await resolvedMissionAwaitingDropOff();
      arriveAegis('ring');
      await expect(commitAwayMissionLifecycleCommand.run(facilitatorDropOff(dropOff, 'aegis')))
        .rejects.toMatchObject({ code: 'failed-precondition' });
      expect(mock.update).not.toHaveBeenCalled();
      expect(mock.set).not.toHaveBeenCalled();
      expect(mock.create).not.toHaveBeenCalled();
    });

    it('lets the facilitator deliver a resolved mission that froze no drop-off ship at all (#605)', async () => {
      const dropOff = await resolvedMissionAwaitingDropOff();
      // No ship of the mission's group was at the mission's system when it resolved.
      const stored = mock.discardMission as { lifecycleRecord: Record<string, unknown> };
      mock.discardMission = { ...stored, lifecycleRecord: { ...stored.lifecycleRecord, legalDropOffShipIds: [] } };
      // The leader's pointer projects the frozen list, as the resolving write left it.
      for (const pointer of Object.values(mock.pointerDocuments) as Array<{ lifecyclePublicState: Record<string, unknown> }>) {
        if (Array.isArray(pointer.lifecyclePublicState.legalDropOffShipIds)) pointer.lifecyclePublicState.legalDropOffShipIds = [];
      }
      await expect(commitAwayMissionLifecycleCommand.run(facilitatorDropOff(dropOff, inPlayShipId)))
        .resolves.toMatchObject({ status: 'committed', publicState: { status: 'complete',
          custody: { status: 'dropped-off', holderUid: 'alice', shipId: inPlayShipId } } });
    });

    it('lets the facilitator deliver when the leader\'s only drop-off ship in play has moved away (#605)', async () => {
      const dropOff = await resolvedMissionAwaitingDropOff();
      // The AEGIS is still in play but has jumped on from the mission's system, 5143.
      mock.navigationState.shipGalacticCoordinates = { ...mock.navigationState.shipGalacticCoordinates as Record<string, string>,
        aegis: '6837' };
      await expect(commitAwayMissionLifecycleCommand.run(dropOff)).rejects.toBeTruthy();
      mock.update.mockClear(); mock.set.mockClear(); mock.create.mockClear();
      await expect(commitAwayMissionLifecycleCommand.run(facilitatorDropOff(dropOff, inPlayShipId)))
        .resolves.toMatchObject({ status: 'committed', publicState: { status: 'complete',
          custody: { status: 'dropped-off', holderUid: 'alice', shipId: inPlayShipId } } });
    });

    // #620: the GM console cannot see the mission's system, so it asks the server
    // which ships the facilitator delivery may target; the reply is the list the
    // facilitatorDropOff command would accept, and the read writes nothing.
    const facilitatorDropOffRead = (uid = 'gm1') => request({
      sessionId: 's1', missionId: mock.discardMissionId, instanceId: 'bridge' }, uid);

    it('tells the facilitator console it may deliver once the leader\'s drop-off ships have all moved away (#620)', async () => {
      await resolvedMissionAwaitingDropOff();
      await expect(readFacilitatorDropOffShips.run(facilitatorDropOffRead())).resolves.toEqual({
        sessionId: 's1', missionId: mock.discardMissionId, shipIds: [] });
      // The AEGIS is still in play but has jumped on from the mission's system, 5143.
      mock.navigationState.shipGalacticCoordinates = { ...mock.navigationState.shipGalacticCoordinates as Record<string, string>,
        aegis: '6837' };
      await expect(readFacilitatorDropOffShips.run(facilitatorDropOffRead())).resolves.toEqual({
        sessionId: 's1', missionId: mock.discardMissionId, shipIds: activeVesselIds });
      expect(mock.update).not.toHaveBeenCalled();
      expect(mock.set).not.toHaveBeenCalled();
      expect(mock.create).not.toHaveBeenCalled();
    });

    // b2fix3 finding 5: the read commits nothing, so it runs as a read-only
    // transaction, which takes no write locks on the session and mission.
    it('reads the facilitator drop-off ships in a read-only transaction', async () => {
      await resolvedMissionAwaitingDropOff();
      mock.navigationState.shipGalacticCoordinates = { ...mock.navigationState.shipGalacticCoordinates as Record<string, string>,
        aegis: '6837' };
      mock.transactionOptions.length = 0;
      await expect(readFacilitatorDropOffShips.run(facilitatorDropOffRead())).resolves.toEqual({
        sessionId: 's1', missionId: mock.discardMissionId, shipIds: activeVesselIds });
      expect(mock.transactionOptions).toEqual([{ readOnly: true }]);
    });

    it('refuses the facilitator drop-off read to the Mission Leader, who has no active facilitator instance (#620)', async () => {
      await resolvedMissionAwaitingDropOff();
      mock.navigationState.shipGalacticCoordinates = { ...mock.navigationState.shipGalacticCoordinates as Record<string, string>,
        aegis: '6837' };
      await expect(readFacilitatorDropOffShips.run(facilitatorDropOffRead('alice')))
        .rejects.toMatchObject({ code: 'permission-denied' });
    });

    it('refuses the facilitator delivery to the Mission Leader, who has no active facilitator instance (#598)', async () => {
      const dropOff = await resolvedMissionAwaitingDropOff();
      arriveAegis('nebula');
      await expect(commitAwayMissionLifecycleCommand.run(facilitatorDropOff(dropOff, inPlayShipId, 'alice')))
        .rejects.toMatchObject({ code: 'permission-denied' });
      expect(mock.update).not.toHaveBeenCalled();
      expect(mock.set).not.toHaveBeenCalled();
      expect(mock.create).not.toHaveBeenCalled();
    });
  });
});

function seedRejoinedMissionFixture() {
  const missionId = 'mission-arrival-fleet-1-A-5143';
  const opportunityId = 'arrival-fleet-1-A-5143';
  const participants = [{ uid: 'alice', roleId: 'wing-commander' }];
  const participantCrafts = [{ participantUid: 'alice', craftIds: ['starlight'] }];
  const deckCards = missionDeck();
  const initialCard = deckCards.find(({ id }) => id === 'A♥')!;
  const remainingCards = deckCards.filter(({ id }) => id !== initialCard.id);
  const deckState = missionDeckStateFromCards([initialCard, ...remainingCards]);
  const bootstrap = createAwayMissionLifecycleBootstrap({
    sessionId: 's1', groupId: 'fleet-1', sourceCycle: 2, revision: 3, participantCrafts,
    lifecycle: {
      missionId, siteCode: 'L', leaderUid: 'alice', participants,
      availableCarrierCraftIds: ['starlight'], deckState, dealtCount: 1,
      initialCards: [{ participantUid: 'alice', cardId: initialCard.id }],
      phase: 'assignment-ready', discardedParticipantUids: ['alice'], discardedCardIds: [initialCard.id],
    },
  });
  if (!bootstrap) throw new Error('Invalid rejoined mission fixture.');
  const handId = awayMissionHandId(missionId, 'alice');
  const privateState = bootstrap.participantStates[0]!.privateState;
  const publicState = bootstrap.participantStates[0]!.publicState;
  mock.discardMissionId = missionId;
  mock.discardMission = {
    schemaVersion: 1, status: 'active', overrun: false, phase: 'assignment-ready', revision: 3,
    discardedParticipantUids: ['alice'], discardedCardIds: [initialCard.id],
    missionId, requestId: 'start-rejoined-mission', actorUid: 'gm1',
    groupId: 'fleet-1', opportunityId, chart: 'A', coordinate: '5143', siteCode: 'L', sourceCycle: 2,
    missionLeaderUid: 'alice', missionLeaderRoleId: 'wing-commander',
    participantSnapshots: participants, participantCrafts, availableCarrierCraftIds: ['starlight'],
    handIds: [handId], cardIds: [initialCard.id], dealtFrom: 0, dealtThrough: 1,
    lifecycleRecord: bootstrap.record,
  };
  mock.missionStartSnapshots[opportunityId] = {
    type: 'away-mission-start-snapshot', schemaVersion: 1, sessionId: 's1',
    requestId: 'start-rejoined-mission', opportunityId, missionId, groupId: 'fleet-1',
    chart: 'A', coordinate: '5143', siteCode: 'L', sourceCycle: 2,
    missionLeader: { uid: 'alice', roleId: 'wing-commander' },
    stateDelta: { missionDeckDealtCountBefore: 0, missionDeckDealtCountAfter: 1 },
    revisions: { missionDeck: { before: 0, after: 1 } },
    inputs: {
      participantSnapshots: participants, participantCrafts,
      availableCarrierCraftIds: ['starlight'], missionLeaderUid: 'alice',
    },
  };
  mock.documents['sessions/s1/serverState/missionDeck'] = { ...deckState, dealtCount: 1 };
  mock.documents[`sessions/s1/awayMissionHands/${handId}`] = {
    type: 'away-mission-hand', sessionId: 's1', handId, missionId, participantUid: 'alice',
    cardId: initialCard.id, rank: initialCard.rank, suit: initialCard.suit, value: initialCard.value,
    phase: privateState.phase, revision: privateState.revision, discarded: true,
    lifecyclePrivateState: privateState,
  };
  mock.pointerDocuments[handId] = {
    type: 'away-mission-hand-pointer', sessionId: 's1', missionId, handId, participantUid: 'alice',
    groupId: 'fleet-1', chart: 'A', coordinate: '5143', siteCode: 'L', sourceCycle: 2,
    participantCount: 1, missionLeaderUid: 'alice', missionLeaderRoleId: 'wing-commander',
    phase: publicState.phase, revision: publicState.revision, discarded: true,
    lifecyclePublicState: publicState,
  };

  const secondPartitionVessels = activeVesselIds.filter((shipId) => shipId !== 'icebreaker');
  const secondPartitionMembers = players.filter(({ id }) => id !== 'alice').map(({ id }) => id);
  players.forEach((player) => { player.fields.fleetGroupId = player.id === 'alice' ? 'fleet-3' : 'fleet-2'; });
  Object.assign(sessionFields, { fleetPartitionRevision: 2 });
  mock.fleetGroups = [
    { id: 'fleet-2', fields: {
      id: 'fleet-2', vesselIds: secondPartitionVessels, memberUids: secondPartitionMembers,
      mergedGroupIds: ['fleet-1'],
    } },
    { id: 'fleet-3', fields: {
      id: 'fleet-3', vesselIds: ['icebreaker'], memberUids: ['alice'],
      memberShipIds: { alice: 'icebreaker' }, mergedGroupIds: ['fleet-1'],
    } },
  ];
  mock.navigationState = {
    revision: 7,
    shipGalacticCoordinates: Object.fromEntries(activeVesselIds.map((shipId) => [shipId, '5143'])),
    pursuitGroups: { 'fleet-2': 3, 'fleet-3': 3 },
  };
  return { missionId };
}

it('continues a mission after rejoin and resplit from the leader’s current physical group, preserving P403 lineage', async () => {
  const { missionId } = seedRejoinedMissionFixture();

  const reply = await commitAwayMissionLifecycleCommand.run(request({
    sessionId: 's1', missionId, requestId: 'assign-after-fleet-rejoin', expectedRevision: 3,
    type: 'assignCards', placements: [],
  }, 'alice'));

  expect(reply).toMatchObject({
    status: 'committed', revision: 4,
    publicState: { groupId: 'fleet-1', status: 'resolved', missionLeaderUid: 'alice' },
  });
  const missionWrite = mock.update.mock.calls.find(([ref]) =>
    ref.path === `sessions/s1/serverState/awayMissions/instances/${missionId}`)?.[1] as
      | Record<string, unknown> | undefined;
  expect(missionWrite).toBeDefined();
  const savedRecord = missionWrite?.lifecycleRecord as Record<string, unknown> | undefined;
  expect(savedRecord).toMatchObject({
    groupId: 'fleet-1',
    legalDropOffShipIds: ['icebreaker'],
  });
  expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({ path: 'sessions/s1' }), expect.any(Object));

  mock.discardMission = { ...mock.discardMission, ...missionWrite };
  mock.update.mockClear(); mock.set.mockClear(); mock.create.mockClear();
  await expect(commitAwayMissionLifecycleCommand.run(request({
    sessionId: 's1', missionId, requestId: 'foreign-fleet-drop-off', expectedRevision: 4,
    type: 'dropOff', shipId: 'aegis',
  }, 'alice'))).rejects.toMatchObject({ code: 'failed-precondition' });
  expect(mock.set).not.toHaveBeenCalled();
  expect(mock.update).not.toHaveBeenCalled();
  expect(mock.create).not.toHaveBeenCalled();
});

it.each(['missing-berth', 'missing-lineage', 'mismatched-pointer', 'malformed-navigation'] as const)(
  'denies rejoined mission continuation without valid current group authority: %s', async kind => {
    const { missionId } = seedRejoinedMissionFixture();
    const currentGroup = mock.fleetGroups.find(({ id }) => id === 'fleet-3')!;
    if (kind === 'missing-berth') delete currentGroup.fields.memberShipIds;
    if (kind === 'missing-lineage') currentGroup.fields.mergedGroupIds = [];
    if (kind === 'mismatched-pointer') players.find(({ id }) => id === 'alice')!.fields.fleetGroupId = 'fleet-2';
    if (kind === 'malformed-navigation') mock.navigationState.revision = Number.MAX_SAFE_INTEGER + 1;

    await expect(commitAwayMissionLifecycleCommand.run(request({
      sessionId: 's1', missionId, requestId: `invalid-current-group-${kind}`, expectedRevision: 3,
      type: 'assignCards', placements: [],
    }, 'alice'))).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mock.set).not.toHaveBeenCalled();
    expect(mock.update).not.toHaveBeenCalled();
    expect(mock.create).not.toHaveBeenCalled();
  },
);
