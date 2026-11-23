import { describe, expect, it } from 'vitest';
import {
  initialClientSessionState,
  reconcileSession,
  type ClientSessionState,
  type SessionReconciliationContext,
  type SessionReconciliationEvent,
} from '@/lib/sessionReconciliation';
import type { GameSession, Player, PlayerDiscoveryProjection } from '@/types/game';

// Command results, outbox replays and feature replies reach the session as
// events too. Each reply names the session it was built from, and the
// reconciliation drops a reply whose basis is no longer shown. In the app that
// drop is a backstop: callers read the basis right before dispatch, after the
// callable returns, so a snapshot that lands during the call is kept off the
// session by each writer's authority checkpoint (`isCurrentSessionAuthority`).
// Capturing the basis before the call is tracked on #461. Every test feeds the
// ordered events one browser receives and asserts on the session the player
// would be shown.

const header = {
  id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'gm1', currentTurn: 3,
  setupRevision: 1, shipUnrest: { shepherd: 1, dione: 0 },
  createdAt: '2026-11-18T00:00:00.000Z', updatedAt: '2026-11-18T00:00:00.000Z',
} as unknown as GameSession;

const scientist: Player = {
  uid: 'u1', sessionId: 's1', displayName: 'Scientist', role: 'player', seatId: 'shepherd-scientist',
  assignedRoleId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist', fleetGroupId: 'fleet-1',
  joinedAt: '2026-11-18T00:00:00.000Z',
};

const discovery: PlayerDiscoveryProjection = {
  groupId: 'fleet-1', shipId: 'shepherd', currentCoordinate: '0000', knownCoordinates: ['0000'],
  knownSystems: { 'system-01': '0000' }, pursuitDistance: 0, navigationLogs: [], revision: 1,
};

function playerContext(): SessionReconciliationContext {
  return {
    sessionId: 's1', playerUid: 'u1', gmInstanceId: undefined, me: scientist, gmInstance: null,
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

const connected = () => replay([
  { type: 'header-snapshot', session: header },
  { type: 'session-freshness', fresh: true },
  { type: 'player', player: scientist },
  { type: 'player-freshness', fresh: true },
  { type: 'player-discovery', projection: discovery },
]);

const nextCycle = { ...header, currentTurn: 4, updatedAt: '2026-11-18T00:05:00.000Z' } as GameSession;

describe.each(['command-result', 'feature-reply'] as const)('session reconciliation: %s', (type) => {
  it('a reply computed against the shown session becomes the shown session', () => {
    const before = connected();
    const basis = before.state.session!;
    const result = { ...basis, setupRevision: 2 } as GameSession;
    delete (result as { turnPhase?: unknown }).turnPhase;

    const { state } = replay([{ type, basis, session: result }], before);

    expect(state.session).toBe(result);
  });

  it('a reply that lands after a newer snapshot is dropped: the newer session stays exactly as shown', () => {
    const before = connected();
    const basis = before.state.session!;
    // The reply was computed before the cycle 4 header arrived.
    const result = { ...basis, setupRevision: 2, shipUnrest: { shepherd: 2, dione: 0 } } as GameSession;
    const newer = replay([
      { type: 'header-snapshot', session: { ...nextCycle, shipUnrest: { shepherd: 3, dione: 0 } } as GameSession },
    ], before);

    const { state } = replay([{ type, basis, session: result }], newer);

    expect(state.session).toBe(newer.state.session);
    expect(state.session).toMatchObject({ currentTurn: 4, setupRevision: 1, shipUnrest: { shepherd: 3, dione: 0 } });
  });

  it('a reply that lands after a newer snapshot never removes a field from it', () => {
    const withPhase = { ...header, turnPhase: { turn: 3 } } as unknown as GameSession;
    const before = replay([{ type: 'header-snapshot', session: withPhase }], connected());
    const basis = before.state.session!;
    const terminal = { ...basis, phase: 'failure' } as GameSession;
    delete (terminal as { turnPhase?: unknown }).turnPhase;
    const newer = replay([
      { type: 'header-snapshot', session: { ...withPhase, updatedAt: '2026-11-18T00:05:00.000Z' } as GameSession },
    ], before);

    const { state } = replay([{ type, basis, session: terminal }], newer);

    expect(state.session).toBe(newer.state.session);
    expect(state.session).toMatchObject({ phase: 'active', turnPhase: { turn: 3 } });
  });

  it('a reply for a session this browser no longer shows is ignored', () => {
    const before = connected();
    const basis = before.state.session!;
    const result = { ...basis, setupRevision: 2 } as GameSession;
    const otherTable = { ...header, id: 's2', name: 'Table two' } as GameSession;

    const { state } = replay([
      { type: 'header-snapshot', session: otherTable },
      { type, basis, session: result },
    ], before);

    expect(state.session).toMatchObject({ id: 's2', setupRevision: 1 });
  });

  it('a reply that names no session while none is shown writes nothing', () => {
    // A caller that read the session after disconnect passes a null basis
    // behind a non-null assertion.
    const basis = null as unknown as GameSession;
    const result = { ...header, setupRevision: 2 } as GameSession;

    const { state } = replay([{ type, basis, session: result }], {
      state: initialClientSessionState(null), context: playerContext(),
    });

    expect(state.session).toBeNull();
  });
});

describe('session reconciliation: resume', () => {
  const candidates: PlayerDiscoveryProjection = {
    ...discovery, candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }],
  };
  const serverSession = { ...nextCycle, setupRevision: 5 } as GameSession;

  it('a persisted snapshot is replaced by the accepted resume reply, which re-hydrates this player', () => {
    const cached = { ...header, currentTurn: 2, shipUnrest: { shepherd: 4 } } as GameSession;
    const restored = { state: initialClientSessionState(cached), context: playerContext() };

    const { next, signals } = reconcileSession(
      restored.state,
      { type: 'resume-result', session: serverSession, player: scientist },
      { ...restored.context, sessionSnapshotFreshness: 'cache' },
    );

    expect(next.session).toBe(serverSession);
    expect(signals.identity).toBe(scientist);
  });

  it('a resume reply starts the reconciliation buffers again: names accepted before it wait for the server to send them again', () => {
    const shown = replay([
      { type: 'player-discovery', projection: candidates },
    ], connected());
    expect(shown.state.session?.currentGroupCandidateReveals?.groupId).toBe('fleet-1');

    const resumed = replay([
      { type: 'resume-result', session: serverSession, player: scientist },
      { type: 'header-snapshot', session: serverSession },
    ], shown);
    expect(resumed.state.session).toMatchObject({ currentTurn: 4, setupRevision: 5 });
    expect(resumed.state.session?.currentGroupCandidateReveals).toBeUndefined();
    expect(resumed.state.session?.playerDiscovery).toBeUndefined();

    const { state } = replay([
      { type: 'player-freshness', fresh: true },
      { type: 'player-discovery', projection: candidates },
    ], resumed);
    expect(state.session?.playerDiscovery).toEqual(candidates);
    expect(state.session?.currentGroupCandidateReveals?.groupId).toBe('fleet-1');
  });

  it('lost station authority keeps the shown session and re-hydrates this player', () => {
    const before = connected();

    const { next, signals } = reconcileSession(before.state, { type: 'station-authority-lost' }, before.context);

    expect(next.session).toBe(before.state.session);
    expect(signals.identity).toBe(scientist);
  });

  it('lost station authority with no session shown changes nothing', () => {
    const { next, signals } = reconcileSession(
      initialClientSessionState(null), { type: 'station-authority-lost' }, playerContext(),
    );

    expect(next.session).toBeNull();
    expect(signals.identity).toBeUndefined();
  });
});
