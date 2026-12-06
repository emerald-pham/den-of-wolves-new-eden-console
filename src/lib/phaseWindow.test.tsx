import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession } from '@/types/game';
import {
  liftedCoordinationOpen, phaseWindowClosedNotice, phaseWindowDeadlinePassed, usePhaseWindowClosed,
} from './phaseWindow';

// #617 round 4: one client mirror of the server's hold-aware window deadline (#679's
// phaseWindowDeadlinePassed), so a console disables an action the server would refuse as late.
const at = (iso: string) => Date.parse(iso);
const phase = {
  turn: 3,
  teamPhaseEndsAt: '2026-09-07T12:05:00.000Z',
  openAirspaceEndsAt: '2026-09-07T12:20:00.000Z',
  airspace: { state: 'restricted' as const, tickerActive: true, pressAccess: false },
};

describe('phaseWindowDeadlinePassed', () => {
  it('closes the Coordination window at its deadline and the Team window at the Team deadline', () => {
    expect(phaseWindowDeadlinePassed(phase, 'open', at('2026-09-07T12:19:59.999Z'))).toBe(false);
    expect(phaseWindowDeadlinePassed(phase, 'open', at('2026-09-07T12:20:00.000Z'))).toBe(true);
    expect(phaseWindowDeadlinePassed(phase, 'restricted', at('2026-09-07T12:04:59.999Z'))).toBe(false);
    expect(phaseWindowDeadlinePassed(phase, 'restricted', at('2026-09-07T12:05:00.000Z'))).toBe(true);
  });

  it('keeps a held window open while it has time left, whatever the clock reads', () => {
    const late = at('2026-09-07T13:00:00.000Z');
    const hold = (window: 'open' | 'restricted', remainingMs: number) => ({
      ...phase, timerPause: { window, remainingMs, pausedAt: '2026-09-07T12:03:00.000Z' },
    });
    expect(phaseWindowDeadlinePassed(hold('restricted', 120_000), 'restricted', late)).toBe(false);
    expect(phaseWindowDeadlinePassed(hold('restricted', 0), 'restricted', late)).toBe(true);
    expect(phaseWindowDeadlinePassed(hold('open', 60_000), 'open', late)).toBe(false);
    // A hold in the Coordination window means Team time had already ended; a Team-window hold
    // leaves the Coordination window still to come.
    expect(phaseWindowDeadlinePassed(hold('open', 60_000), 'restricted', late)).toBe(true);
    expect(phaseWindowDeadlinePassed(hold('restricted', 60_000), 'open', late)).toBe(false);
  });

  it('fails closed on a missing or malformed clock', () => {
    const now = at('2026-09-07T12:00:00.000Z');
    expect(phaseWindowDeadlinePassed(undefined, 'open', now)).toBe(true);
    expect(phaseWindowDeadlinePassed({ state: 'lifted' }, 'restricted', now)).toBe(true);
    expect(phaseWindowDeadlinePassed({ ...phase, openAirspaceEndsAt: 'soon' }, 'open', now)).toBe(true);
  });
});

// #679 R7-N3: the shared gate for every timed Coordination console, tested directly. It is open
// only while airspace is lifted and the server would still take a request: before the deadline,
// or past it while a hold keeps time left.
describe('liftedCoordinationOpen', () => {
  const lifted = { ...phase, airspace: { state: 'lifted' as const, tickerActive: true, pressAccess: true } };
  const late = at('2026-09-07T13:00:00.000Z');
  const held = (remainingMs: number) => ({
    ...lifted, timerPause: { window: 'open' as const, remainingMs, pausedAt: '2026-09-07T12:10:00.000Z' },
  });

  it('stays closed during Team Phase, even with Coordination time ahead', () => {
    expect(liftedCoordinationOpen(phase, at('2026-09-07T12:10:00.000Z'))).toBe(false);
  });

  it('is open in lifted airspace until the Coordination deadline and closes at it', () => {
    expect(liftedCoordinationOpen(lifted, at('2026-09-07T12:19:59.999Z'))).toBe(true);
    expect(liftedCoordinationOpen(lifted, at('2026-09-07T12:20:00.000Z'))).toBe(false);
  });

  it('stays open past the deadline while a hold has time left, and closes once the hold is spent', () => {
    expect(liftedCoordinationOpen(held(60_000), late)).toBe(true);
    expect(liftedCoordinationOpen(held(0), late)).toBe(false);
  });

  it('fails closed on a missing or unreadable phase', () => {
    expect(liftedCoordinationOpen(undefined, at('2026-09-07T12:10:00.000Z'))).toBe(false);
    expect(liftedCoordinationOpen({ airspace: { state: 'lifted' } }, at('2026-09-07T12:10:00.000Z'))).toBe(false);
    expect(liftedCoordinationOpen({ ...lifted, openAirspaceEndsAt: 'soon' }, at('2026-09-07T12:10:00.000Z')))
      .toBe(false);
  });
});

it('says which window closed and what the player can do next', () => {
  expect(phaseWindowClosedNotice('open', 'Jumps are'))
    .toBe('Coordination window closed // Jumps are only available during Coordination Phase. Wait for the next cycle.');
  expect(phaseWindowClosedNotice('restricted', 'Maintenance is'))
    .toBe('Team Time ended // Maintenance is only available during Team Phase. Wait for the next cycle.');
});

describe('usePhaseWindowClosed', () => {
  beforeEach(() => {
    // This device reads 12:04:00; the server last wrote the session at 12:04:50.
    vi.useFakeTimers({ now: new Date('2026-09-07T12:04:00.000Z') });
    useSessionStore.setState({ session: { updatedAt: '2026-09-07T12:04:50.000Z' } as unknown as GameSession });
  });
  afterEach(() => {
    vi.useRealTimers();
    useSessionStore.getState().reset();
  });

  it('closes on the server-time floor at the deadline without another update', () => {
    const { result } = renderHook(() => usePhaseWindowClosed(phase, 'restricted'));
    expect(result.current).toBe(false);
    act(() => { vi.advanceTimersByTime(9_999); });
    expect(result.current).toBe(false);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe(true);
  });

  // #617 C-S1: a timer delay above 2^31-1 ms fires at once, so an uncapped wait for a far deadline
  // re-arms and re-renders the console in a loop.
  it('waits for a deadline more than 24.8 days away without re-rendering in a loop', () => {
    const far = { ...phase, teamPhaseEndsAt: '2999-01-01T00:10:00.000Z', openAirspaceEndsAt: '2999-01-01T00:25:00.000Z' };
    let renders = 0;
    renderHook(() => { renders += 1; return usePhaseWindowClosed(far, 'restricted'); });
    const settled = renders;
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(renders - settled).toBe(0);
  });

  it('stays open where the gate does not apply, such as a facilitator control', () => {
    const { result } = renderHook(() => usePhaseWindowClosed(undefined, 'open', false));
    expect(result.current).toBe(false);
  });
});
