import { beforeEach, describe, expect, it } from 'vitest';
import { INITIAL_SHIP_RESOURCES } from '@/data/resources';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, Voyage33Admission, Voyage33MaintenanceState, Voyage33MovementState } from '@/types/game';
import { emptyVoyage33MaintenanceState } from '../../functions/src/voyage33Maintenance';
import { VOYAGE_33_ID } from '../../functions/src/voyageAdmission';
import { createCommandClient, type CommandClient } from './commandClient';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from './inMemoryCommandTransport';
import { dockVoyage33Movement, jumpVoyage33Movement } from './voyage33MovementService';

const admission = (sessionId: string): Voyage33Admission => ({
  type: 'voyage-admission',
  sessionId: sessionId as Voyage33Admission['sessionId'],
  id: VOYAGE_33_ID,
  status: 'admitted',
  crisisId: 'arrival-1',
  crisisRevision: 3,
  population: 40_000,
  unrest: 0,
  hostShipId: null,
  commitments: {
    requiresHostDocking: true,
    hostProvidesResources: true,
    maintenanceSteps: [1, 2, 3, 4],
    maxConsoleCharges: 1,
  },
});

function phase(kind: 'team' | 'coordination') {
  const now = Date.now();
  return {
    turn: 1,
    teamPhaseEndsAt: new Date(kind === 'team' ? now + 60_000 : now - 60_000).toISOString(),
    openAirspaceEndsAt: new Date(now + 60_000).toISOString(),
    airspace: {
      state: kind === 'team' ? 'restricted' as const : 'lifted' as const,
      tickerActive: true,
      pressAccess: false,
    },
  };
}

function movementState(coordinate = '0000', revision = 0, lastJumpTurn?: number): Voyage33MovementState {
  return {
    id: VOYAGE_33_ID,
    coordinate,
    revision,
    jumpState: lastJumpTurn === undefined ? {} : { lastJumpTurn },
  };
}

function maintenanceState(
  hostShipId: string | null = null,
  dockingRevision = 0,
): Voyage33MaintenanceState {
  const base = emptyVoyage33MaintenanceState(hostShipId);
  return {
    ...base,
    dockingRevision,
    cycle: {
      ...base.cycle,
      turn: 1,
      charges: [],
    },
  };
}

function sessionFixture(
  sessionId = 'voyage-session-a',
  overrides: Partial<GameSession> = {},
): GameSession {
  return {
    id: sessionId as GameSession['id'],
    name: 'Movement test',
    joinCode: '4821',
    phase: 'active',
    currentTurn: 1,
    activeVesselIds: ['aegis', 'dione'],
    admittedVesselIds: [VOYAGE_33_ID],
    voyage33Admission: admission(sessionId),
    voyage33Maintenance: maintenanceState(),
    turnPhase: phase('team'),
    shipGalacticCoordinates: { aegis: '0000', dione: '5143' },
    shipResources: {
      aegis: { ...INITIAL_SHIP_RESOURCES.aegis, fuel: 5 },
      dione: { ...INITIAL_SHIP_RESOURCES.dione, fuel: 3 },
    },
    shipDamage: {},
    organiserSystems: {
      'system-01': '0000',
      'system-02': '5143',
      'system-03': '1413',
      'system-04': '9997',
    },
    organiserSites: {
      '0000': { code: 'A', name: 'Origin site', candidate: false, summary: '' },
      '5143': { code: 'B', name: 'Known nearby site', candidate: false, summary: '' },
    },
    ...overrides,
  } as GameSession;
}

function installGm(session: GameSession, role: 'gm' | 'player' = 'gm', instanceId = 'gm-instance-1') {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(session, {
    uid: 'gm-user',
    sessionId: session.id,
    displayName: 'Facilitator',
    role,
    seatId: null,
    joinedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setGmInstance({
    id: instanceId,
    sessionId: session.id,
    uid: 'gm-user',
    name: 'Bridge console',
    deviceLabel: 'test browser',
    claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();
  if (role === 'gm') useSessionStore.getState().setVoyage33MovementProjection(session.voyage33Movement, true);
}

function dockReply(sessionId: string, requestId: string, expectedMovementRevision = 0, expectedDockingRevision = 0) {
  const movement = movementState('0000', expectedMovementRevision);
  const maintenance = maintenanceState('aegis', expectedDockingRevision + 1);
  return {
    status: 'committed',
    sessionId,
    requestId,
    shipId: VOYAGE_33_ID,
    hostShipId: 'aegis',
    expectedMovementRevision,
    committedMovementRevision: movement.revision,
    expectedDockingRevision,
    currentDockingRevision: maintenance.dockingRevision,
    movementState: movement,
    maintenanceState: maintenance,
  };
}

function jumpReply(sessionId: string, requestId: string) {
  const movement = movementState('5143', 6, 1);
  const maintenance = maintenanceState(null, 8);
  return {
    status: 'jumped',
    sessionId,
    requestId,
    shipId: VOYAGE_33_ID,
    previousHostShipId: 'aegis',
    expectedMovementRevision: 5,
    committedMovementRevision: movement.revision,
    expectedDockingRevision: 7,
    currentDockingRevision: maintenance.dockingRevision,
    movementState: movement,
    maintenanceState: maintenance,
    transition: {
      id: `voyage-jump-${requestId}`,
      shipId: VOYAGE_33_ID,
      origin: '0000',
      destination: '5143',
      occurredAt: '2026-01-01T00:00:00.000Z',
    },
    fuelSpent: 1,
  };
}

let transport: InMemoryCommandTransport;
let commands: CommandClient;
let minted = 0;

const lostResponse = () => Object.assign(new Error('response lost'), { code: 'functions/unavailable' });
const sentRequestIds = () => transport.calls.map((call) => call.payload.requestId);

beforeEach(() => {
  transport = createInMemoryCommandTransport();
  minted = 0;
  commands = createCommandClient(transport, () => `voyage-request-${++minted}`);
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
});

describe('authenticated Voyage 33-0 movement service', () => {
  it('sends the exact docking command from a fresh GM session and validates its receipt', async () => {
    const session = sessionFixture();
    installGm(session);
    expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(true);
    transport.handle((_callable, payload) => dockReply(session.id, payload.requestId as string));

    await expect(dockVoyage33Movement(commands, 'aegis')).resolves.toMatchObject({ status: 'committed' });
    expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();

    expect(transport.calls).toEqual([{ callable: 'dockVoyage33', payload: {
      sessionId: session.id,
      shipId: VOYAGE_33_ID,
      hostShipId: 'aegis',
      instanceId: 'gm-instance-1',
      requestId: 'voyage-request-1',
      expectedMovementRevision: 0,
      expectedDockingRevision: 0,
    } }]);
  });

  it('sends a currently projected jump without a Jump Drive charge and accepts the host-fuel receipt', async () => {
    const sessionId = 'voyage-session-jump';
    const session = sessionFixture(sessionId, {
      turnPhase: phase('coordination'),
      voyage33Movement: movementState('0000', 5),
      voyage33Maintenance: maintenanceState('aegis', 7),
    });
    installGm(session);
    transport.handle((_callable, payload) => jumpReply(sessionId, payload.requestId as string));

    await expect(jumpVoyage33Movement(commands, '5143')).resolves.toMatchObject({ status: 'jumped', fuelSpent: 1 });
    // A receipt alone must not replace the authorized private listener state.
    expect(useSessionStore.getState().session?.voyage33Movement).toEqual(movementState('0000', 5));

    expect(transport.calls).toEqual([{ callable: 'jumpVoyage33', payload: {
      sessionId,
      shipId: VOYAGE_33_ID,
      hostShipId: 'aegis',
      destination: '5143',
      instanceId: 'gm-instance-1',
      requestId: 'voyage-request-1',
      expectedMovementRevision: 5,
      expectedDockingRevision: 7,
    } }]);
  });

  it('requires a fresh private view after public-header hydration before sending a movement command', async () => {
    const session = sessionFixture('voyage-session-private-readiness', {
      voyage33Movement: movementState('0000', 0),
    });
    installGm(session);
    const actor = useSessionStore.getState().me!;
    useSessionStore.getState().setIdentity(session, actor);
    expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();
    expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(false);

    await expect(dockVoyage33Movement(commands, 'aegis')).rejects.toThrow(/private.*projection|projection.*fresh/i);
    expect(transport.calls).toEqual([]);
  });

  it.each([
    ['dock', 'cache'], ['jump', 'cache'],
    ['dock', 'missing'], ['jump', 'missing'],
    ['dock', 'stale'], ['jump', 'stale'],
  ] as const)('blocks %s after the private view becomes %s', async (action, reason) => {
    const session = sessionFixture(`voyage-private-${action}-${reason}`, {
      turnPhase: phase(action === 'dock' ? 'team' : 'coordination'),
      voyage33Movement: movementState('0000', 5),
      voyage33Maintenance: maintenanceState('aegis', 7),
    });
    installGm(session);
    if (reason === 'cache') {
      useSessionStore.getState().setVoyage33MovementProjection(undefined, false);
      useSessionStore.getState().setSessionSnapshotFreshness('cache');
    } else if (reason === 'missing') {
      useSessionStore.getState().setVoyage33MovementProjection(undefined, false);
    } else {
      // A stale private document is rejected by the listener and clears its
      // readiness independently of the still-fresh public session snapshot.
      useSessionStore.getState().setVoyage33MovementProjectionFresh(false);
    }
    transport.handle((_callable, payload) => action === 'dock'
      ? dockReply(session.id, payload.requestId as string, 0, 7)
      : jumpReply(session.id, payload.requestId as string));
    await expect(action === 'dock' ? dockVoyage33Movement(commands, 'aegis') : jumpVoyage33Movement(commands, '5143'))
      .rejects.toThrow(reason === 'cache' ? /live|reconnect/i : /private.*projection|projection.*fresh/i);
    expect(transport.calls).toEqual([]);
  });

  it('blocks non-GM or cached-session commands before sending', async () => {
    const session = sessionFixture('voyage-session-stale');
    installGm(session, 'player');
    await expect(dockVoyage33Movement(commands, 'aegis')).rejects.toThrow();
    useSessionStore.getState().setIdentity(session, {
      uid: 'gm-user', sessionId: session.id, displayName: 'Facilitator', role: 'gm', seatId: null,
      joinedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setSessionSnapshotFreshness('cache');
    await expect(dockVoyage33Movement(commands, 'aegis')).rejects.toThrow(/server snapshot|reconnect|live/i);
    expect(transport.calls).toEqual([]);
  });

  it('keeps one request id for the exact same command after an ambiguous transport failure', async () => {
    const session = sessionFixture('voyage-session-retry');
    installGm(session);
    transport.handle(() => { throw lostResponse(); });

    await expect(dockVoyage33Movement(commands, 'aegis')).rejects.toMatchObject({
      name: 'Voyage33MovementUncertainError',
    });
    transport.handle((_callable, payload) => dockReply(session.id, payload.requestId as string));
    await expect(dockVoyage33Movement(commands, 'aegis')).resolves.toMatchObject({ status: 'committed' });

    expect(sentRequestIds()).toEqual(['voyage-request-1', 'voyage-request-1']);
  });

  it('reports a confirmed rejection with normalised copy instead of the server text (#487)', async () => {
    const session = sessionFixture('voyage-session-rejected-copy');
    installGm(session);
    transport.handle(() => {
      throw Object.assign(new Error('dockVoyage33: host aegis docking revision 4 != 3'), { code: 'functions/permission-denied' });
    });

    await expect(dockVoyage33Movement(commands, 'aegis')).rejects.toMatchObject({
      name: 'Voyage33MovementRejectedError',
      message: 'This command is not available to the current station.',
    });
  });

  it('reports uncertainty whenever the command outcome is unknown, even for a failure that carries details', async () => {
    const session = sessionFixture('voyage-session-internal-details');
    installGm(session);
    transport.handle(() => {
      throw Object.assign(new Error('dockVoyage33 crashed after commit'), { code: 'functions/internal', details: { stage: 'write' } });
    });

    await expect(dockVoyage33Movement(commands, 'aegis')).rejects.toMatchObject({
      name: 'Voyage33MovementUncertainError',
      message: expect.stringMatching(/retry the exact action/i),
    });
  });

  it('sends a duplicate of an in-flight command once and resolves the duplicate to no receipt', async () => {
    const session = sessionFixture('voyage-session-duplicate');
    installGm(session);
    let release!: () => void;
    transport.handle((_callable, payload) => new Promise((resolve) => {
      release = () => resolve(dockReply(session.id, payload.requestId as string));
    }));

    const first = dockVoyage33Movement(commands, 'aegis');
    await expect(dockVoyage33Movement(commands, 'aegis')).resolves.toBeNull();
    release();
    await expect(first).resolves.toMatchObject({ status: 'committed' });
    expect(transport.calls).toHaveLength(1);
  });

  it('does not accept a late receipt after the GM instance changes and reuses its id after recovery', async () => {
    const session = sessionFixture('voyage-session-context-switch');
    installGm(session);
    const originalInstance = useSessionStore.getState().gmInstance!;
    transport.handle((_callable, payload) => {
      useSessionStore.getState().setGmInstance({
        ...originalInstance,
        id: 'replacement-instance',
      });
      return dockReply(session.id, payload.requestId as string);
    });

    await expect(dockVoyage33Movement(commands, 'aegis')).rejects.toMatchObject({
      name: 'Voyage33MovementUncertainError',
      message: expect.stringMatching(/GM instance or live session context changed/i),
    });
    useSessionStore.getState().setGmInstance(originalInstance);
    // Recovery requires the replacement private listener's server callback.
    useSessionStore.getState().setVoyage33MovementProjection(undefined, true);
    transport.handle((_callable, payload) => dockReply(session.id, payload.requestId as string));
    await expect(dockVoyage33Movement(commands, 'aegis')).resolves.toMatchObject({ status: 'committed' });

    expect(sentRequestIds()).toEqual(['voyage-request-1', 'voyage-request-1']);
  });

  it('returns a stale receipt without treating it as a committed docking command', async () => {
    const session = sessionFixture('voyage-session-stale-receipt');
    installGm(session);
    transport.handle((_callable, payload) => ({
      status: 'stale',
      sessionId: session.id,
      requestId: payload.requestId,
      shipId: VOYAGE_33_ID,
      expectedMovementRevision: 0,
      currentMovementRevision: 1,
      expectedDockingRevision: 0,
      currentDockingRevision: 0,
    }));

    await expect(dockVoyage33Movement(commands, 'aegis')).resolves.toMatchObject({
      status: 'stale',
      currentMovementRevision: 1,
    });
  });

  it('rejects a jump outside the current facilitator navigation projection', async () => {
    const session = sessionFixture('voyage-session-private-route', {
      turnPhase: phase('coordination'),
      voyage33Movement: movementState('0000', 1),
      voyage33Maintenance: maintenanceState('aegis', 2),
    });
    installGm(session);

    await expect(jumpVoyage33Movement(commands, '4888')).rejects.toThrow(/current.*navigation|projected|known/i);
    expect(transport.calls).toEqual([]);
  });
});
