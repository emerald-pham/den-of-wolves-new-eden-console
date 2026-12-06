import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, TurnPhase } from '@/types/game';
import AirspaceStatusView from './AirspaceStatusView';

// #617 round 2 (617-A1 extension, 0.5.99): the airspace clearance line reads the session's
// server-time floor. It only describes clearance; the server still refuses a late movement.
const initialStore = useSessionStore.getState();
const lifted: TurnPhase = {
  turn: 2,
  teamPhaseEndsAt: '2026-09-07T11:50:00.000Z',
  openAirspaceEndsAt: '2026-09-07T12:05:00.000Z',
  airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
};

beforeEach(() => {
  // This device clock reads 12:00, five minutes before the window ends.
  vi.useFakeTimers({ now: new Date('2026-09-07T12:00:00.000Z') });
});

afterEach(() => {
  vi.useRealTimers();
  useSessionStore.setState(initialStore, true);
});

it('reports restricted airspace once the server-time floor has passed the window, though this device clock runs behind', () => {
  useSessionStore.setState({ session: { updatedAt: '2026-09-07T12:06:00.000Z' } as unknown as GameSession });
  render(<AirspaceStatusView phase={lifted} current />);
  expect(screen.getByRole('status', { name: 'Current airspace clearance' }))
    .toHaveTextContent('Airspace restricted // local craft remain docked.');
});

it('keeps local movement authorized while the server-time floor is still inside the window', () => {
  useSessionStore.setState({ session: { updatedAt: '2026-09-07T12:03:00.000Z' } as unknown as GameSession });
  render(<AirspaceStatusView phase={lifted} current />);
  expect(screen.getByRole('status', { name: 'Current airspace clearance' }))
    .toHaveTextContent('Airspace open // local movement authorized.');
});
