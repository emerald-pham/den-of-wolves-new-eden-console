import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, TurnPhase } from '@/types/game';
import EmergencyTimerPauseControl from './EmergencyTimerPauseControl';

// #617 round 3 (617-A1 extension, 0.5.99): the facilitator's emergency interlock reads the session's
// server-time floor to decide whether a cycle clock is still running. The server still refuses a
// pause once the window has ended; this only stops a slow facilitator device offering one.
vi.mock('@/lib/sessionService', () => ({ setEmergencyTimerPaused: vi.fn() }));

const initialStore = useSessionStore.getState();
const phase: TurnPhase = {
  turn: 2,
  teamPhaseEndsAt: '2026-09-07T11:50:00.000Z',
  openAirspaceEndsAt: '2026-09-07T12:01:00.000Z',
  airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
};

beforeEach(() => {
  // This facilitator device reads 12:00, a minute before the window ends.
  vi.useFakeTimers({ now: new Date('2026-09-07T12:00:00.000Z') });
});

afterEach(() => {
  vi.useRealTimers();
  useSessionStore.setState(initialStore, true);
});

it('stands by once the server-time floor has passed the window, though this device clock runs behind', () => {
  // The session root was last written at 12:02 by the server.
  useSessionStore.setState({ session: { updatedAt: '2026-09-07T12:02:00.000Z' } as unknown as GameSession });
  render(<EmergencyTimerPauseControl phase={phase} connection="live" />);
  expect(screen.getByRole('status')).toHaveTextContent('Emergency timer // Standby');
  expect(screen.getByRole('button', { name: 'Disarm interlock // Pause timer' })).toBeDisabled();
});

it('stays armed while the server-time floor is still inside the window', () => {
  useSessionStore.setState({ session: { updatedAt: '2026-09-07T12:00:30.000Z' } as unknown as GameSession });
  render(<EmergencyTimerPauseControl phase={phase} connection="live" />);
  expect(screen.getByRole('status')).toHaveTextContent('Emergency timer // Armed');
  expect(screen.getByRole('button', { name: 'Disarm interlock // Pause timer' })).toBeEnabled();
});
