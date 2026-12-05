import { describe, expect, it } from 'vitest';
import {
  initialClientSessionState,
  reconcileSession,
  type ClientSessionState,
  type SessionReconciliationContext,
  type SessionReconciliationEvent,
} from '@/lib/sessionReconciliation';
import type { GameSession, Player, PlayerDiscoveryProjection } from '@/types/game';

// Each test feeds the ordered listener events a returning browser receives and
// asserts on the session the player would be shown. The context follows the
// store the way the app does: connection and freshness signals are applied,
// and an accepted player projection becomes `me`.

const header = {
  id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'gm1', currentTurn: 3,
  createdAt: '2026-11-18T00:00:00.000Z', updatedAt: '2026-11-18T00:00:00.000Z',
} as unknown as GameSession;

const scientist: Player = {
  uid: 'u1', sessionId: 's1', displayName: 'Scientist', role: 'player', seatId: 'shepherd-scientist',
  assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist', fleetGroupId: 'fleet-1',
  joinedAt: '2026-11-18T00:00:00.000Z',
};

const facilitator: Player = {
  uid: 'gm1', sessionId: 's1', displayName: 'Facilitator', role: 'gm', seatId: null,
  joinedAt: '2026-11-18T00:00:00.000Z',
};

const discovery: PlayerDiscoveryProjection = {
  groupId: 'fleet-1', shipId: 'shepherd', currentCoordinate: '0000', knownCoordinates: ['0000'],
  knownSystems: { 'system-01': '0000' }, pursuitDistance: 0, navigationLogs: [], revision: 1,
  candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }],
};

function playerContext(): SessionReconciliationContext {
  return {
    sessionId: 's1', playerUid: 'u1', gmInstanceId: undefined, me: scientist, gmInstance: null,
    connection: 'connecting', sessionSnapshotFreshness: 'unknown',
  };
}

function facilitatorContext(): SessionReconciliationContext {
  const gmInstance = { id: 'gm-instance-1', sessionId: 's1', uid: 'gm1' };
  return {
    sessionId: 's1', playerUid: 'gm1', gmInstanceId: gmInstance.id, me: facilitator, gmInstance,
    connection: 'connecting', sessionSnapshotFreshness: 'unknown',
  };
}

interface Replay {
  readonly state: ClientSessionState;
  readonly context: SessionReconciliationContext;
}

function replay(
  events: readonly SessionReconciliationEvent[],
  start: Replay = { state: initialClientSessionState(header), context: playerContext() },
): Replay {
  let { state, context } = start;
  for (const event of events) {
    const { next, signals } = reconcileSession(state, event, context);
    state = next;
    context = {
      ...context,
      ...(signals.connection ? { connection: signals.connection } : {}),
      ...(signals.sessionSnapshotFreshness ? { sessionSnapshotFreshness: signals.sessionSnapshotFreshness } : {}),
      ...(event.type === 'player' ? { me: event.player } : {}),
    };
  }
  return { state, context };
}

const connectedPlayer: readonly SessionReconciliationEvent[] = [
  { type: 'header-snapshot', session: header },
  { type: 'session-freshness', fresh: true },
  { type: 'player', player: scientist },
  { type: 'player-freshness', fresh: true },
  { type: 'player-discovery', projection: discovery },
];

describe('session reconciliation', () => {
  it('connect: shows the header, the own-ship chart and the current group candidate names', () => {
    const { state } = replay(connectedPlayer);

    expect(state.session).toMatchObject({
      id: 's1',
      currentTurn: 3,
      playerDiscovery: discovery,
      shipGalacticCoordinates: { shepherd: '0000' },
      shipNavigationLogs: { shepherd: [] },
      currentGroupCandidateReveals: {
        groupId: 'fleet-1', candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }], revision: 1,
      },
    });
  });

  it('a public header update keeps the projections the player already accepted', () => {
    const connected = replay(connectedPlayer);
    const { state } = replay([
      { type: 'header-snapshot', session: { ...header, currentTurn: 4, updatedAt: '2026-11-18T00:05:00.000Z' } },
    ], connected);

    expect(state.session?.currentTurn).toBe(4);
    expect(state.session?.playerDiscovery).toEqual(discovery);
    expect(state.session?.shipGalacticCoordinates).toEqual({ shepherd: '0000' });
    expect(state.session?.currentGroupCandidateReveals?.candidateReveals)
      .toEqual([{ code: 'N', title: 'Ancient Jump Ring' }]);
  });

  it('a public header update keeps the facilitator organiser chart and candidate checkpoint', () => {
    const checkpoint = { cycle: 6 as const, planExists: true, checkedAt: '2026-11-18T00:01:00.000Z' };
    const { state } = replay([
      { type: 'header-snapshot', session: header },
      { type: 'session-freshness', fresh: true },
      { type: 'gm-discovery', projection: {
        organiserSystems: { 'system-01': '0000', 'system-17': '8378' },
        pursuitDistances: { 'fleet-1': 2 },
        candidatePlanCheckpoint: checkpoint,
      } },
      { type: 'header-snapshot', session: { ...header, currentTurn: 4, updatedAt: '2026-11-18T00:05:00.000Z' } },
    ], { state: initialClientSessionState(header), context: facilitatorContext() });

    expect(state.session).toMatchObject({
      currentTurn: 4,
      organiserSystems: { 'system-01': '0000', 'system-17': '8378' },
      pursuitDistances: { 'fleet-1': 2 },
      candidatePlanCheckpoint: checkpoint,
    });
  });

  // #620: a newer facilitator projection without a part's receipt (the game started, or the parts
  // rejoined) must not leave the old receipt on screen.
  it('a facilitator projection without pursuit receipts withdraws the ones shown before', () => {
    const cycle = { cause: 'cycle' as const, scoreBefore: 3, scoreAfter: 5, distanceBefore: 1, distanceAfter: 1,
      cycleRise: 2 as const };
    const shown = replay([
      { type: 'header-snapshot', session: header },
      { type: 'session-freshness', fresh: true },
      { type: 'gm-discovery', projection: { pursuitGroups: { 'fleet-1': 5 }, pursuitPartReceipts: { 'fleet-1': cycle } } },
    ], { state: initialClientSessionState(header), context: facilitatorContext() });
    expect(shown.state.session?.pursuitPartReceipts).toEqual({ 'fleet-1': cycle });

    const { state } = replay([{ type: 'gm-discovery', projection: { pursuitGroups: { 'fleet-1': 2 } } }], shown);
    expect(state.session).not.toHaveProperty('pursuitPartReceipts');
  });

  it('projection update: candidate names wait for a server-fresh player projection, then appear', () => {
    const waiting = replay([
      { type: 'header-snapshot', session: header },
      { type: 'session-freshness', fresh: true },
      { type: 'player', player: scientist },
      { type: 'player-discovery', projection: discovery },
    ]);
    expect(waiting.state.session?.currentGroupCandidateReveals).toBeUndefined();
    expect(waiting.state.session?.playerDiscovery).toBeUndefined();

    const { state } = replay([{ type: 'player-freshness', fresh: true }], waiting);
    expect(state.session?.playerDiscovery).toEqual(discovery);
    expect(state.session?.currentGroupCandidateReveals?.groupId).toBe('fleet-1');
  });
  it('transient error: keeps the last snapshot offline and withdraws candidate names until the server re-sends them', () => {
    const offline = replay([{ type: 'listener-error' }], replay(connectedPlayer));

    expect(offline.context).toMatchObject({ connection: 'offline', sessionSnapshotFreshness: 'cache' });
    expect(offline.state.session).toMatchObject({ id: 's1', currentTurn: 3, shipGalacticCoordinates: { shepherd: '0000' } });
    expect(offline.state.session?.currentGroupCandidateReveals).toBeUndefined();
    expect(offline.state.session?.playerDiscovery?.candidateReveals).toEqual([]);

    const reconnected = replay([
      { type: 'session-freshness', fresh: true },
      { type: 'player-freshness', fresh: true },
    ], offline);
    expect(reconnected.state.session?.currentGroupCandidateReveals).toBeUndefined();

    const { state } = replay([{ type: 'player-discovery', projection: discovery }], reconnected);
    expect(state.session?.currentGroupCandidateReveals?.candidateReveals)
      .toEqual([{ code: 'N', title: 'Ancient Jump Ring' }]);
  });

  // The listener reports a permission-denied or not-found member read by
  // withdrawing the actor, dropping both freshness signals and then raising
  // the error. Clearing the snapshot is the resume's decision, not the listener's.
  it('permission-denied or not-found: keeps the snapshot offline for resume to decide, without private candidate names', () => {
    const revoked = replay([
      { type: 'player', player: { ...scientist, connected: false } },
      { type: 'player-freshness', fresh: false },
      { type: 'session-freshness', fresh: false },
      { type: 'listener-error' },
    ], replay(connectedPlayer));

    expect(revoked.context).toMatchObject({ connection: 'offline', sessionSnapshotFreshness: 'cache' });
    expect(revoked.state.session).toMatchObject({ id: 's1', currentTurn: 3 });
    expect(revoked.state.session?.currentGroupCandidateReveals).toBeUndefined();

    // Read access returning later does not bring back names accepted before it was lost.
    const { state } = replay([
      { type: 'player', player: scientist },
      { type: 'session-freshness', fresh: true },
      { type: 'player-freshness', fresh: true },
    ], revoked);
    expect(state.session?.currentGroupCandidateReveals).toBeUndefined();
  });

  it('a connection drop recorded outside the listener withdraws candidate names', () => {
    const connected = replay(connectedPlayer);
    const { state } = replay([{ type: 'authority-changed', previous: {
      connection: 'live', sessionSnapshotFreshness: 'server', gmInstanceId: undefined,
      sessionId: 's1', uid: 'u1', role: 'player',
    } }], { state: connected.state, context: { ...connected.context, connection: 'offline' } });

    expect(state.session?.currentGroupCandidateReveals).toBeUndefined();
    expect(state.playerProjectionFresh).toBe(false);
  });
  it('loss of GM authority clears the organiser chart and says so', () => {
    const facilitating = replay([
      { type: 'header-snapshot', session: header },
      { type: 'session-freshness', fresh: true },
      { type: 'gm-discovery', projection: {
        organiserSystems: { 'system-01': '0000', 'system-17': '8378' },
        pursuitDistances: { 'fleet-1': 2 },
        candidatePlanCheckpoint: { cycle: 6, planExists: true, checkedAt: '2026-11-18T00:01:00.000Z' },
      } },
    ], { state: initialClientSessionState(header), context: facilitatorContext() });

    const demoted = reconcileSession(
      facilitating.state,
      { type: 'player', player: { ...facilitator, role: 'player' } },
      facilitating.context,
    );
    expect(demoted.signals.gmAuthorityLost).toBe(true);
    expect(demoted.next.session).toMatchObject({ id: 's1', currentTurn: 3 });
    expect(demoted.next.session?.organiserSystems).toBeUndefined();
    expect(demoted.next.session?.pursuitDistances).toBeUndefined();
    expect(demoted.next.session?.candidatePlanCheckpoint).toBeUndefined();

    // A later reconnect does not replay the facilitator projection received before the loss.
    const { state } = replay([
      { type: 'session-freshness', fresh: false },
      { type: 'session-freshness', fresh: true },
    ], { state: demoted.next, context: { ...facilitating.context, me: { ...facilitator, role: 'player' } } });
    expect(state.session?.organiserSystems).toBeUndefined();
  });
});

describe('session reconciliation: freshness and identity rules', () => {
  const connectedFacilitator = () => replay([
    { type: 'header-snapshot', session: header },
    { type: 'session-freshness', fresh: true },
    { type: 'player', player: facilitator },
  ], { state: initialClientSessionState(header), context: facilitatorContext() });

  const voyagePosition = (revision: number) => ({
    voyage33MovementAuthority: 'current' as const,
    voyage33Movement: { id: 'voyage-33-0' as const, coordinate: '1413', revision, jumpState: {} },
  });

  it('after a player snapshot, a header update keeps candidate names hidden until the player projection is fresh again', () => {
    const waiting = replay([
      { type: 'player', player: scientist },
      { type: 'header-snapshot', session: { ...header, currentTurn: 4, updatedAt: '2026-11-18T00:05:00.000Z' } },
    ], replay(connectedPlayer));
    expect(waiting.state.session?.currentTurn).toBe(4);
    expect(waiting.state.session?.currentGroupCandidateReveals).toBeUndefined();

    const { state } = replay([{ type: 'player-freshness', fresh: true }], waiting);
    expect(state.session?.currentGroupCandidateReveals?.groupId).toBe('fleet-1');
  });

  it('a listener error before the session was ever fresh drops candidate names buffered for it and reports lost freshness', () => {
    const buffered = replay([
      { type: 'header-snapshot', session: header },
      { type: 'player', player: scientist },
      { type: 'player-freshness', fresh: true },
      { type: 'player-discovery', projection: discovery },
    ]);
    expect(buffered.state.session?.currentGroupCandidateReveals).toBeUndefined();

    const failed = reconcileSession(buffered.state, { type: 'listener-error' }, buffered.context);
    expect(failed.signals.freshnessLost).toBe(true);

    const { state } = replay([
      { type: 'session-freshness', fresh: true },
      { type: 'player-freshness', fresh: true },
    ], { state: failed.next, context: { ...buffered.context, connection: 'offline', sessionSnapshotFreshness: 'cache' } });
    expect(state.session?.currentGroupCandidateReveals).toBeUndefined();
    expect(state.session?.playerDiscovery).toBeUndefined();
  });

  it('after a listener error before the session was ever fresh, candidate names wait for a fresh player projection', () => {
    const reconnected = replay([
      { type: 'header-snapshot', session: header },
      { type: 'player', player: scientist },
      { type: 'player-freshness', fresh: true },
      { type: 'listener-error' },
      { type: 'session-freshness', fresh: true },
      { type: 'player-discovery', projection: discovery },
    ]);
    expect(reconnected.state.session?.currentGroupCandidateReveals).toBeUndefined();

    const { state } = replay([{ type: 'player-freshness', fresh: true }], reconnected);
    expect(state.session?.currentGroupCandidateReveals?.groupId).toBe('fleet-1');
  });

  it('a player header update never carries the fleet-wide chart, even when the header holds it', () => {
    const { state } = replay([
      { type: 'header-snapshot', session: {
        ...header,
        organiserSystems: { 'system-17': '8378' },
        pursuitDistances: { 'fleet-1': 2 },
        shipGalacticCoordinates: { shepherd: '0000', aegis: '5143' },
      } as GameSession },
    ], replay(connectedPlayer));

    expect(state.session?.organiserSystems).toBeUndefined();
    expect(state.session?.pursuitDistances).toBeUndefined();
    expect(state.session?.shipGalacticCoordinates).toEqual({ shepherd: '0000' });
  });

  it('a facilitator projection that arrived before this player became GM is not shown on promotion', () => {
    const member: Player = { ...facilitator, role: 'player' };
    const promoted = replay([
      { type: 'header-snapshot', session: header },
      { type: 'session-freshness', fresh: true },
      { type: 'player', player: member },
      { type: 'gm-discovery', projection: { organiserSystems: { 'system-17': '8378' } } },
      { type: 'player', player: facilitator },
    ], { state: initialClientSessionState(header), context: { ...facilitatorContext(), me: member } });

    expect(promoted.state.session?.organiserSystems).toBeUndefined();
  });

  it('a facilitator who loses and regains GM authority accepts the server Voyage 33 position whatever its revision', () => {
    const regained = replay([
      { type: 'gm-discovery', projection: voyagePosition(5) },
      { type: 'player', player: { ...facilitator, role: 'player' } },
      { type: 'player', player: facilitator },
    ], connectedFacilitator());

    const { signals } = reconcileSession(
      regained.state, { type: 'gm-discovery', projection: voyagePosition(3) }, regained.context,
    );
    expect(signals.voyage33Movement).toEqual({ movement: voyagePosition(3).voyage33Movement, fresh: true });
  });

  it('within one GM authority, an older Voyage 33 position withdraws the shown one and a newer one replaces it', () => {
    const shown = replay([{ type: 'gm-discovery', projection: voyagePosition(5) }], connectedFacilitator());

    const older = reconcileSession(shown.state, { type: 'gm-discovery', projection: voyagePosition(4) }, shown.context);
    expect(older.signals.voyage33Movement).toEqual({ movement: undefined, fresh: false });

    const newer = reconcileSession(older.next, { type: 'gm-discovery', projection: voyagePosition(6) }, shown.context);
    expect(newer.signals.voyage33Movement).toEqual({ movement: voyagePosition(6).voyage33Movement, fresh: true });
  });
});

// #590: a member's header comes from a polled read, while its discovery
// projection is a live listener. In the V1 Ring run the discovery arrived while
// the shown header still said Casting, and the panel never appeared until a reload.
describe('session reconciliation: a candidate reveal that overtakes the header', () => {
  const casting = { ...header, phase: 'casting' } as GameSession;
  const connectedWhileCasting = () => replay([
    { type: 'header-snapshot', session: casting },
    { type: 'session-freshness', fresh: true },
    { type: 'player', player: scientist },
    { type: 'player-freshness', fresh: true },
  ], { state: initialClientSessionState(casting), context: playerContext() });

  it('shows the reveal on the open page once the header catches up, and keeps it across the next player snapshot', () => {
    const early = replay([{ type: 'player-discovery', projection: discovery }], connectedWhileCasting());
    expect(early.state.session?.currentGroupCandidateReveals).toBeUndefined();

    const caughtUp = replay([{ type: 'header-snapshot', session: header }], early);
    expect(caughtUp.state.session?.currentGroupCandidateReveals).toEqual({
      groupId: 'fleet-1', candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }], revision: 1,
    });

    const { state } = replay([
      { type: 'player', player: scientist },
      { type: 'player-freshness', fresh: true },
    ], caughtUp);
    expect(state.session?.currentGroupCandidateReveals?.candidateReveals)
      .toEqual([{ code: 'N', title: 'Ancient Jump Ring' }]);
  });

  it('shows nothing once the header catches up when the early reveal belongs to another group', () => {
    const { state } = replay([
      { type: 'player-discovery', projection: { ...discovery, groupId: 'fleet-2' } },
      { type: 'header-snapshot', session: header },
    ], connectedWhileCasting());
    expect(state.session?.currentGroupCandidateReveals).toBeUndefined();
  });

  it('shows nothing when the header moves on to the debrief instead', () => {
    const { state } = replay([
      { type: 'player-discovery', projection: discovery },
      { type: 'header-snapshot', session: { ...header, phase: 'debrief' } as GameSession },
    ], connectedWhileCasting());
    expect(state.session?.currentGroupCandidateReveals).toBeUndefined();
  });

  it('shows nothing once the header catches up after server freshness was lost in between', () => {
    const { state } = replay([
      { type: 'player-discovery', projection: discovery },
      { type: 'session-freshness', fresh: false },
      { type: 'header-snapshot', session: header },
      { type: 'session-freshness', fresh: true },
    ], connectedWhileCasting());
    expect(state.session?.currentGroupCandidateReveals).toBeUndefined();
  });
});

// #645 SP-O2: the server publishes a member the navigation of the ship they are aboard (their
// berth) while their role still serves a ship. A taxi passenger is aboard a ship of the part the
// taxi carried them to; a craft captain is aboard the ship their craft is docked with. The client
// shows the ship the server names, as long as that ship is in the projection's own part and the
// projection is for the member's own part. An ended role still sees no ship's navigation.
describe('the berth the server names (#645 SP-O2)', () => {
  const passenger: Player = {
    ...scientist, seatId: 'wing-commander', assignedRoleId: 'wing-commander', activeConsoleRoleId: 'wing-commander',
    fleetGroupId: 'fleet-2',
  };
  const craftCaptain: Player = {
    ...scientist, seatId: null, assignedRoleId: 'dione-captain', activeConsoleRoleId: null,
    replacementRoleId: 'gorgoneion-captain', replacementStatus: null, fleetGroupId: 'fleet-1',
  };
  const aboard = (groupId: string, shipId: string, fleetGroupVesselIds: readonly string[]): PlayerDiscoveryProjection => ({
    groupId, fleetGroupVesselIds, shipId, currentCoordinate: '1413', knownCoordinates: ['0000', '1413'],
    knownSystems: { 'system-01': '0000', 'system-02': '1413' }, pursuitDistance: 1, pursuitValue: 3,
    navigationLogs: [], revision: 4,
  });
  const connect = (player: Player, projection: PlayerDiscoveryProjection) => replay([
    { type: 'header-snapshot', session: header },
    { type: 'session-freshness', fresh: true },
    { type: 'player', player },
    { type: 'player-freshness', fresh: true },
    { type: 'player-discovery', projection },
  ], { state: initialClientSessionState(header), context: { ...playerContext(), me: player } }).state.session;

  it('shows a taxi passenger the navigation of the host ship the taxi carried them to', () => {
    const projection = aboard('fleet-2', 'shepherd', ['shepherd']);
    expect(connect(passenger, projection)).toMatchObject({
      playerDiscovery: projection,
      shipGalacticCoordinates: { shepherd: '1413' },
      shipNavigationLogs: { shepherd: [] },
    });
  });

  it('shows a craft captain the navigation of the host ship their craft is docked with', () => {
    const projection = aboard('fleet-1', 'aegis', ['aegis', 'dione']);
    expect(connect(craftCaptain, projection)).toMatchObject({
      playerDiscovery: projection,
      shipGalacticCoordinates: { aegis: '1413' },
    });
  });

  it.each([
    ['names a berth outside its own part', passenger, aboard('fleet-2', 'dione', ['shepherd'])],
    ['is for another part than the member\'s own', passenger, aboard('fleet-1', 'shepherd', ['shepherd'])],
    ['reaches a member whose role ended', { ...passenger, replacementRoleId: 'wolf-commander', replacementStatus: null },
      aboard('fleet-2', 'shepherd', ['shepherd'])],
    // Review T1: a member awaiting a re-role still has their old role's vessel by catalog, so only the
    // ended-role refusal keeps a late projection that names a ship of their part from being shown.
    ['reaches a member awaiting a re-role', { ...passenger, replacementRoleId: null, replacementStatus: 'awaiting-re-role' },
      aboard('fleet-2', 'shepherd', ['shepherd', 'quellon'])],
  ] as const)('shows no ship\'s navigation from a projection that %s', (_case, player, projection) => {
    const session = connect(player, projection);
    expect(session?.playerDiscovery).toBeUndefined();
    expect(session?.shipGalacticCoordinates).toBeUndefined();
    expect(session?.shipNavigationLogs).toBeUndefined();
  });
});
