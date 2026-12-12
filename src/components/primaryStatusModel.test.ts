import { describe, expect, it } from 'vitest';
import type { GameSession, GmInstance, Player, TurnPhase } from '@/types/game';
import type { CommunicationError } from '@/store/useSessionStore';
import { primaryStatusModel, type PrimaryStatusContext } from './primaryStatusModel';

function context(overrides: Partial<PrimaryStatusContext> = {}): PrimaryStatusContext {
  return {
    pathname: '/roles',
    session: { id: 's1', name: 'Table one', joinCode: '4821', phase: 'lobby', currentTurn: 0 } as GameSession,
    player: null,
    facilitatorActive: false,
    facilitatorAccessAuthenticated: false,
    facilitator: null,
    roleBrief: null,
    communicationError: null,
    connection: 'live',
    snapshotFreshness: 'server',
    ...overrides,
  };
}

it('reports Cycle 0, lobby phase, and the current role-selection location without guessing authority', () => {
  expect(primaryStatusModel(context())).toMatchObject({
    cycle: 'CYCLE 0',
    phase: 'LOBBY',
    location: 'SESSION // ROLE SELECT',
    authority: 'AUTHORITY // AWAITING PLAYER PROJECTION',
    nextAction: 'SELECT A PLAYER MODE OR AUTHORIZE FACILITATOR ACCESS IN SETTINGS',
    failureState: 'NO ACTIVE FAILURE REPORTED',
    severity: 'normal',
  });
});

it('uses the server-owned phase projection and calls the numbered clock a cycle', () => {
  const session = {
    id: 's1',
    name: 'Table one',
    joinCode: '4821',
    phase: 'active',
    currentTurn: 3,
    turnPhase: {
      turn: 3,
      teamPhaseEndsAt: '2026-09-22T14:05:00.000Z',
      openAirspaceEndsAt: '2026-09-22T14:20:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
  } as GameSession;

  expect(primaryStatusModel(context({ pathname: '/ships/aegis/roles/admiral', session }))).toMatchObject({
    cycle: 'CYCLE 3',
    phase: 'ACTIVE // TEAM PHASE // AIRSPACE RESTRICTED',
    location: 'AEGIS // Admiral',
    nextAction: 'REVIEW THE CURRENT SHIP STATION ACTIONS',
  });
});

it('identifies shuttle, replacement, and observer locations from the active route', () => {
  expect(primaryStatusModel(context({ pathname: '/shuttles/starlight' })).location)
    .toContain('SHUTTLE //');
  expect(primaryStatusModel(context({ pathname: '/replacement/commissar' })).location)
    .toBe('Icebreaker // Commissar');
  expect(primaryStatusModel(context({ pathname: '/ships/aegis/observer' })).location)
    .toBe('SHIP // AEGIS // OBSERVER VIEW');
});

it('names mission, attack, and debrief locations and keeps error copy on cycle terminology', () => {
  expect(primaryStatusModel(context({ pathname: '/missions/away-team' })).location)
    .toBe('MISSION // AWAY-TEAM');
  expect(primaryStatusModel(context({ pathname: '/attacks/wolf' })).location)
    .toBe('ATTACK // WOLF');
  expect(primaryStatusModel(context({ pathname: '/debrief' })).nextAction)
    .toBe('REVIEW THE DEBRIEF');
  expect(primaryStatusModel(context({
    communicationError: {
      code: 'failed-precondition',
      message: 'Turn 3 claim rejected // review the turn report.',
    } as CommunicationError,
  })).failureState).toBe('Cycle 3 claim rejected // review the cycle report.');
});

it('reports only current facilitator authority and an explicit ship write grant', () => {
  const facilitator = {
    sessionId: 's1',
    name: 'Kara',
    shipConsoleWriteGrant: { shipId: 'aegis' },
  } as GmInstance;
  expect(primaryStatusModel(context({
    pathname: '/ships/aegis/observer',
    facilitatorActive: true,
    facilitator,
  })).authority).toBe('FACILITATOR OBSERVER // SHIP WRITE GRANT ACTIVE');
  expect(primaryStatusModel(context({
    pathname: '/ships/dione/observer',
    facilitatorActive: true,
    facilitator,
  })).authority).toBe('FACILITATOR OBSERVER // READ ONLY');
});

it('never presents cached or reconnecting projections as current authority or failure status', () => {
  const cachedPlayer = {
    role: 'player',
    activeConsoleRoleId: 'admiral',
  } as Player;
  expect(primaryStatusModel(context({
    player: cachedPlayer,
    connection: 'offline',
    snapshotFreshness: 'cache',
  })).authority).toContain('LAST REPORTED // VERIFY LIVE AUTHORITY');
  expect(primaryStatusModel(context({
    player: cachedPlayer,
    connection: 'offline',
    snapshotFreshness: 'cache',
  })).failureState).toBe('SESSION OFFLINE // SAVED VIEW MAY BE STALE');
});

it('shows the reported command failure or authoritative game outcome as the failure state', () => {
  const communicationError = {
    code: 'permission-denied',
    message: 'Station claim rejected // refresh the live seat map.',
  } as CommunicationError;
  expect(primaryStatusModel(context({ communicationError })).failureState)
    .toBe(communicationError.message);

  const session = {
    id: 's1',
    name: 'Table one',
    joinCode: '4821',
    phase: 'failure',
    currentTurn: 5,
    gameOutcome: {
      type: 'game-outcome',
      result: 'failure',
      cause: 'pursuit-limit',
      cycle: 5,
      navigationRevision: 2,
      occurredAt: '2026-09-22T14:20:00.000Z',
    },
  } as GameSession;
  expect(primaryStatusModel(context({ session })).failureState)
    .toBe('GAME FAILURE // PURSUIT LIMIT // CYCLE 5');
});

it('reports a committed candidate ending as a completed game, never a failure', () => {
  const session = {
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'success', currentTurn: 2,
    gameOutcome: {
      type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'P',
      cycle: 2, occurredAt: '2026-12-01T12:00:00.000Z',
    },
  } as GameSession;
  const model = primaryStatusModel(context({ session }));
  expect(model.failureState).toBe('GAME COMPLETE // NEW EDEN STATION // CYCLE 2');
  expect(model.severity).toBe('normal');
});

describe('the coordination phase line after a lifted window', () => {
  const OPEN_WINDOW_ENDS_AT = '2026-09-22T14:20:00.000Z';
  function liftedSession(timerPause?: TurnPhase['timerPause']): GameSession {
    return {
      id: 's1',
      name: 'Table one',
      joinCode: '4821',
      phase: 'active',
      currentTurn: 3,
      turnPhase: {
        turn: 3,
        teamPhaseEndsAt: '2026-09-22T14:05:00.000Z',
        openAirspaceEndsAt: OPEN_WINDOW_ENDS_AT,
        airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
        ...(timerPause ? { timerPause } : {}),
      },
    } as GameSession;
  }

  it('reports the airspace closed, as the fleet ticker does, once the open window has passed its deadline', () => {
    const afterDeadline = Date.parse('2026-09-22T14:30:00.000Z');
    expect(primaryStatusModel(context({ session: liftedSession() }), afterDeadline).phase)
      .toBe('ACTIVE // COORDINATION PHASE COMPLETE // AIRSPACE CLOSED');
  });

  it('keeps reporting the airspace open inside the open window', () => {
    const insideWindow = Date.parse('2026-09-22T14:10:00.000Z');
    expect(primaryStatusModel(context({ session: liftedSession() }), insideWindow).phase)
      .toBe('ACTIVE // COORDINATION PHASE // AIRSPACE OPEN');
  });

  it('keeps reporting the airspace open while the cycle clock is paused, even past the stored deadline', () => {
    const paused = liftedSession({
      window: 'open',
      remainingMs: 300_000,
      pausedAt: '2026-09-22T14:15:00.000Z',
    });
    const afterStoredDeadline = Date.parse('2026-09-22T14:30:00.000Z');
    expect(primaryStatusModel(context({ session: paused }), afterStoredDeadline).phase)
      .toBe('ACTIVE // COORDINATION PHASE // AIRSPACE OPEN');
  });
});

// #645 round 3: the header's own " // " separator never runs into a printed role name that carries it.
it('names the base small-ship Capybara Captain without repeating the header separator', () => {
  const captain = { role: 'player', replacementRoleId: 'capybara-small-captain', activeConsoleRoleId: null } as unknown as Player;
  expect(primaryStatusModel(context({ player: captain })).authority)
    .toBe('PLAYER // Capybara Captain, base small ship // REASSIGNED');
  expect(primaryStatusModel(context({ player: captain, connection: 'offline', snapshotFreshness: 'cache' })).authority)
    .toBe('PLAYER // Capybara Captain, base small ship // LAST REPORTED // VERIFY LIVE AUTHORITY');
  expect(primaryStatusModel(context({ pathname: '/replacement/capybara-small-captain' })).location)
    .toBe('S.A.N.S. Capybara // Capybara Captain, base small ship');
});

// #617 (0.6.4 lane 1, item 10): a facilitator whose name the view does not hold, on a view that is not live, read
// "FACILITATOR // LAST REPORTED // LAST REPORTED // VERIFY LIVE AUTHORITY". The header says LAST REPORTED once.
it('says LAST REPORTED once for a facilitator without a name on a view that is not live', () => {
  for (const overrides of [
    { facilitatorActive: true, facilitator: null },
    { player: { role: 'gm' } as Player, facilitator: null },
  ] satisfies Partial<PrimaryStatusContext>[]) {
    expect(primaryStatusModel(context({
      ...overrides,
      connection: 'offline',
      snapshotFreshness: 'cache',
    })).authority).toBe('FACILITATOR // LAST REPORTED // VERIFY LIVE AUTHORITY');
  }
  expect(primaryStatusModel(context({
    facilitatorActive: true,
    facilitator: { name: 'Ada' } as GmInstance,
    connection: 'offline',
    snapshotFreshness: 'cache',
  })).authority).toBe('FACILITATOR // Ada // LAST REPORTED // VERIFY LIVE AUTHORITY');
});
