import { expect, it } from 'vitest';
import {
  extendActiveTurnPhase,
  isTurnPhaseTimerActive,
  openAirspaceDeadlinePassed,
  pauseActiveTurnPhase,
  resumePausedTurnPhase,
  startTurnPhase,
  teamPhaseDeadlinePassed,
  turnStateForPhase,
  turnStateState,
  updateTurnStateForPhase,
} from './turnZero';

const phase = {
  turn: 3,
  teamPhaseEndsAt: '2026-09-07T12:05:00.000Z',
  openAirspaceEndsAt: '2026-09-07T12:20:00.000Z',
  airspace: { state: 'restricted' as const, tickerActive: true, pressAccess: false },
};

it('extends a live restricted window and preserves its full open window', () => {
  expect(extendActiveTurnPhase(
    phase,
    'restricted',
    Date.parse('2026-09-07T12:00:00.000Z'),
  )).toEqual({
    ...phase,
    teamPhaseEndsAt: '2026-09-07T12:10:00.000Z',
    openAirspaceEndsAt: '2026-09-07T12:25:00.000Z',
  });
});

it('extends a live open window without moving the restricted deadline', () => {
  expect(extendActiveTurnPhase(
    {
      ...phase,
      teamPhaseEndsAt: '2026-09-07T11:55:00.000Z',
      airspace: { ...phase.airspace, state: 'lifted' },
    },
    'open',
    Date.parse('2026-09-07T12:00:00.000Z'),
  )).toEqual({
    ...phase,
    teamPhaseEndsAt: '2026-09-07T11:55:00.000Z',
    openAirspaceEndsAt: '2026-09-07T12:25:00.000Z',
    airspace: { ...phase.airspace, state: 'lifted' },
  });
});

it('does not extend a window that is not currently active', () => {
  expect(extendActiveTurnPhase(
    phase,
    'open',
    Date.parse('2026-09-07T12:00:00.000Z'),
  )).toBeUndefined();
  expect(extendActiveTurnPhase(
    phase,
    'restricted',
    Date.parse('2026-09-07T12:06:00.000Z'),
  )).toBeUndefined();
});

it('pauses and resumes the server-owned clock without losing the held time', () => {
  const paused = pauseActiveTurnPhase(
    phase,
    Date.parse('2026-09-07T12:02:00.000Z'),
  );

  expect(paused).toEqual({
    ...phase,
    timerPause: {
      window: 'restricted',
      remainingMs: 3 * 60_000,
      pausedAt: '2026-09-07T12:02:00.000Z',
    },
  });
  expect(isTurnPhaseTimerActive(paused, Date.parse('2026-09-07T12:30:00.000Z'))).toBe(true);

  expect(resumePausedTurnPhase(
    paused!,
    Date.parse('2026-09-07T12:04:00.000Z'),
  )).toEqual({
    ...phase,
    teamPhaseEndsAt: '2026-09-07T12:07:00.000Z',
    openAirspaceEndsAt: '2026-09-07T12:22:00.000Z',
  });
});

it('does not create a second pause or extend a paused window', () => {
  const paused = pauseActiveTurnPhase(phase, Date.parse('2026-09-07T12:02:00.000Z'))!;
  expect(pauseActiveTurnPhase(paused, Date.parse('2026-09-07T12:03:00.000Z'))).toEqual(paused);
  expect(extendActiveTurnPhase(
    paused,
    'restricted',
    Date.parse('2026-09-07T12:03:00.000Z'),
  )).toBeUndefined();
});

it('records a complete turn entity across the existing Team-to-Coordination boundary', () => {
  const startedAt = '2026-09-07T12:00:00.000Z';
  const team = startTurnPhase(1, Date.parse(startedAt));
  const initial = turnStateForPhase(team, 7, 1, startedAt);

  expect(initial).toEqual({
    currentTurn: 1,
    maxTurn: 7,
    phase: 'team',
    phaseRevision: 1,
    startedAt,
    endsAt: '2026-09-07T12:10:00.000Z',
  });
  expect(turnStateState(initial)).toEqual(initial);
  expect(updateTurnStateForPhase(team, initial)).toEqual(initial);

  const coordination = {
    ...team,
    airspace: { ...team.airspace, state: 'lifted' as const },
  };
  expect(updateTurnStateForPhase(coordination, initial)).toEqual({
    currentTurn: 1,
    maxTurn: 7,
    phase: 'coordination',
    phaseRevision: 2,
    startedAt: '2026-09-07T12:10:00.000Z',
    endsAt: '2026-09-07T12:30:00.000Z',
  });
});

it('rejects an incomplete or impossible turn entity without inventing a fallback', () => {
  expect(turnStateState({
    currentTurn: 1,
    maxTurn: 7,
    phase: 'team',
    phaseRevision: 1,
    startedAt: '2026-09-07T12:00:00.000Z',
  })).toBeUndefined();
  expect(turnStateState({
    currentTurn: 8,
    maxTurn: 7,
    phase: 'coordination',
    phaseRevision: 2,
    startedAt: '2026-09-07T12:10:00.000Z',
    endsAt: '2026-09-07T12:30:00.000Z',
  })).toBeUndefined();
});

// #679: one helper decides both window deadlines for every timed callable. Each
// case below protects a different branch of it.
it.each([
  ['1 ms before the open deadline', Date.parse('2026-09-07T12:19:59.999Z'), false],
  ['exactly at the open deadline', Date.parse('2026-09-07T12:20:00.000Z'), true],
])('decides the open deadline with no hold %s (#679)', (_label, now, passed) => {
  expect(openAirspaceDeadlinePassed(phase, now)).toBe(passed);
});

it.each([
  ['1 ms before the Team deadline', Date.parse('2026-09-07T12:04:59.999Z'), false],
  ['exactly at the Team deadline', Date.parse('2026-09-07T12:05:00.000Z'), true],
])('decides the Team deadline with no hold %s (#679)', (_label, now, passed) => {
  expect(teamPhaseDeadlinePassed(phase, now)).toBe(passed);
});

it.each([
  ['an open-window hold with time left keeps the open window', 'open', 60_000, false, true],
  ['an open-window hold with no time left has passed the open deadline', 'open', 0, true, true],
  ['a Team-window hold with time left keeps both windows', 'restricted', 60_000, false, false],
  ['a Team-window hold with no time left has passed only the Team deadline', 'restricted', 0, false, true],
] as const)('decides a held clock by the window it holds: %s (#679)', (_label, window, remainingMs, openPassed, teamPassed) => {
  // Long after both stored deadlines: a held clock must ignore them.
  const held = { ...phase, timerPause: { window, remainingMs, pausedAt: '2026-09-07T12:01:00.000Z' } };
  const now = Date.parse('2026-09-07T13:00:00.000Z');
  expect(openAirspaceDeadlinePassed(held, now)).toBe(openPassed);
  expect(teamPhaseDeadlinePassed(held, now)).toBe(teamPassed);
});
