import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession } from '@/types/game';
import { AirspaceTimerControls, DradisAirspaceTimer } from './TurnPhaseTimer';

it('shows a paused phase as a red, frozen emergency instrument', () => {
  const phase = {
    turn: 2,
    teamPhaseEndsAt: '2026-09-07T12:05:00.000Z',
    openAirspaceEndsAt: '2026-09-07T12:20:00.000Z',
    airspace: { state: 'restricted' as const, tickerActive: true, pressAccess: false },
    timerPause: {
      window: 'restricted' as const,
      remainingMs: 180_000,
      pausedAt: '2026-09-07T12:02:00.000Z',
    },
  };

  const timer = render(<DradisAirspaceTimer phase={phase} />).getByRole('status');

  expect(timer).toHaveAttribute(
    'aria-label',
    'Airspace closed // 03:00 remaining // emergency timer paused',
  );
  expect(timer).toHaveAttribute('data-tone', 'red');
  expect(screen.getByText('Facilitator resume required')).toBeInTheDocument();
});

it('labels an automatic empty-session hold without implying GM intervention', () => {
  render(<DradisAirspaceTimer phase={{
    turn: 2,
    teamPhaseEndsAt: '2026-09-07T12:05:00.000Z',
    openAirspaceEndsAt: '2026-09-07T12:20:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    timerPause: { reason: 'empty-session', window: 'restricted', remainingMs: 180_000, pausedAt: '2026-09-07T12:02:00.000Z' },
  }} />);
  expect(screen.getByRole('status')).toHaveAccessibleName('Airspace closed // 03:00 remaining // awaiting reconnect');
  expect(screen.getByRole('status')).toHaveAttribute('data-tone', 'blue');
  expect(screen.getByText('Resumes on reconnect')).toBeInTheDocument();
  expect(screen.queryByText('Facilitator resume required')).not.toBeInTheDocument();
});

// 0.5.99 (617-A1 extension): every countdown reads the same server-time floor as the attack
// deadline. The session's server-written `updatedAt` (the member read's time, or the root's last
// write for the facilitator) is a floor: the server's clock had reached it before this device did.
describe('server-time floor', () => {
  const initialStore = useSessionStore.getState();
  const phase = {
    turn: 2,
    teamPhaseEndsAt: '2026-09-07T12:05:00.000Z',
    openAirspaceEndsAt: '2026-09-07T12:20:00.000Z',
    airspace: { state: 'restricted' as const, tickerActive: true, pressAccess: false },
  };

  beforeEach(() => {
    // This device's clock reads 12:00:00, three minutes behind the server.
    vi.useFakeTimers({ now: new Date('2026-09-07T12:00:00.000Z') });
    useSessionStore.setState({ session: { updatedAt: '2026-09-07T12:03:00.000Z' } as unknown as GameSession });
  });

  afterEach(() => {
    vi.useRealTimers();
    useSessionStore.setState(initialStore, true);
  });

  it('counts the DRADIS airspace timer from the server-time floor when this device clock runs behind', () => {
    render(<DradisAirspaceTimer phase={phase} />);
    expect(screen.getByRole('status')).toHaveAccessibleName('Airspace closed // 02:00 remaining');
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(screen.getByRole('status')).toHaveAccessibleName('Airspace closed // 01:59 remaining');
  });

  it('counts the AEGIS airspace timers from the same floor', () => {
    render(<AirspaceTimerControls phase={phase} />);
    expect(screen.getByRole('button', { name: 'Airspace closed timer // 02:00 // no manual control' })).toBeDisabled();
  });

  it('keeps the device clock when it already runs ahead of the server reference', () => {
    useSessionStore.setState({ session: { updatedAt: '2026-09-07T11:58:00.000Z' } as unknown as GameSession });
    render(<DradisAirspaceTimer phase={phase} />);
    expect(screen.getByRole('status')).toHaveAccessibleName('Airspace closed // 05:00 remaining');
  });
});
