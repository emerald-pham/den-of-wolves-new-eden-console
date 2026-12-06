import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession } from '@/types/game';
import { DeadlineTimeLeft } from './DeadlineTimeLeft';

// #617 attack-status follow-up 1: the shared "time left" readout every Wolf attack deadline uses.
const DEADLINE = '2026-10-04T10:10:00.000Z';
const initialStore = useSessionStore.getState();

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-10-04T10:07:30.000Z') });
});

afterEach(() => {
  vi.useRealTimers();
  useSessionStore.setState(initialStore, true);
});

it('counts down in words and stops ticking at the deadline without claiming an outcome', () => {
  const { container } = render(<p>Attack deadline <DeadlineTimeLeft deadlineAt={DEADLINE} /></p>);
  expect(container).toHaveTextContent('Attack deadline // 2 min left');

  act(() => { vi.advanceTimersByTime(91_000); });
  expect(container).toHaveTextContent('// under a minute left');

  act(() => { vi.advanceTimersByTime(59_000); });
  expect(container).toHaveTextContent('// deadline reached, awaiting the server');
  // Nothing can change the text after the deadline until the projection does, so the timer stops.
  expect(vi.getTimerCount()).toBe(0);
});

it('never announces the ticking value to a screen reader', () => {
  const { container } = render(<p>Attack deadline <DeadlineTimeLeft deadlineAt={DEADLINE} /></p>);
  expect(container.querySelector('[aria-live]')).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByRole('timer')).toBeNull();
});

it('stops its timer when the view unmounts', () => {
  const view = render(<DeadlineTimeLeft deadlineAt={DEADLINE} />);
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  view.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it('reads the clock again when a hidden tab returns, so a throttled timer cannot leave it behind', () => {
  const { container } = render(<DeadlineTimeLeft deadlineAt={DEADLINE} />);
  expect(container).toHaveTextContent('2 min left');
  // A hidden tab's timers may not run at all; the clock moves on regardless.
  vi.setSystemTime(new Date('2026-10-04T10:09:45.000Z'));
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(container).toHaveTextContent('under a minute left');
});

it('uses the server reference when this device clock runs behind it', () => {
  // The projection was written at 10:09:10 by the server; this device still reads 10:07:30.
  const { container } = render(<DeadlineTimeLeft deadlineAt={DEADLINE} serverTime="2026-10-04T10:09:10.000Z" />);
  expect(container).toHaveTextContent('under a minute left');
});

it('shows the time left frozen when the hold began, from the hold record, without ticking', () => {
  useSessionStore.setState({
    session: {
      currentTurn: 2,
      turnPhase: {
        turn: 2,
        teamPhaseEndsAt: '2026-10-04T10:00:00.000Z',
        openAirspaceEndsAt: DEADLINE,
        airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
        // The hold began 4 min 10 s before the deadline; the device clock has since moved on.
        timerPause: { window: 'open', remainingMs: 250_000, pausedAt: '2026-10-04T10:05:50.000Z' },
      },
    } as unknown as GameSession,
  });
  const timersBefore = vi.getTimerCount();
  const { container } = render(<p>Attack deadline <DeadlineTimeLeft deadlineAt={DEADLINE} /></p>);
  expect(container).toHaveTextContent('Attack deadline // 4 min left // emergency hold');
  expect(vi.getTimerCount()).toBe(timersBefore);
  expect(container.querySelector('[aria-live]')).toBeNull();
});

it('names the shared hold instead of counting while the clock is held', () => {
  useSessionStore.setState({
    session: {
      currentTurn: 2,
      turnPhase: {
        turn: 2,
        teamPhaseEndsAt: '2026-10-04T10:00:00.000Z',
        openAirspaceEndsAt: DEADLINE,
        airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
        timerPause: { window: 'open', remainingMs: 150_000, pausedAt: '2026-10-04T10:07:30.000Z' },
      },
    } as unknown as GameSession,
  });
  // Setting the session starts the store's own timers, so compare against the count before render.
  const timersBefore = vi.getTimerCount();
  const { container } = render(<DeadlineTimeLeft deadlineAt={DEADLINE} />);
  expect(container).toHaveTextContent('// emergency hold');
  expect(vi.getTimerCount()).toBe(timersBefore);
});
