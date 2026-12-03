import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import CommunicationError from './CommunicationError';
import { normalizeCommandError } from '@/lib/commandErrors';

beforeEach(() => {
  vi.useFakeTimers();
  useSessionStore.getState().reset();
});

afterEach(() => vi.useRealTimers());

it('shows a dismissible Wolf Communications Interception Code and expires', () => {
  useSessionStore.getState().setCommunicationError({
    code: 'failed-precondition', message: 'That GM instance is already gone.',
  });
  const { rerender } = render(<CommunicationError />);

  expect(screen.getByRole('alert')).toHaveTextContent(
    'Error — Wolf Communications Interception Code: failed-precondition',
  );
  expect(screen.getByRole('alert')).toHaveTextContent(
    'The command could not be completed. Refresh the live state and try again.',
  );

  fireEvent.click(screen.getByRole('button', { name: /dismiss error/i }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();

  act(() => {
    useSessionStore.getState().setCommunicationError({
      code: 'Wolf Intercepted Request Timeout',
      message: 'The queued command expired before the connection returned.',
    });
  });
  rerender(<CommunicationError />);
  expect(screen.getByRole('alert')).toHaveTextContent('Error — Wolf Intercepted Request Timeout');
  expect(screen.getByRole('alert')).toHaveTextContent('Reference: WCI-TIMEOUT-15000');
  act(() => vi.advanceTimersByTime(6_000));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('keeps station reselection guidance visible until the player dismisses it', () => {
  useSessionStore.getState().setCommunicationError({
    kind: 'station-selection-required',
    code: 'permission-denied',
    message: 'Your previous station is no longer available. Return to station select and reselect your role.',
  });
  render(<CommunicationError />);

  act(() => vi.advanceTimersByTime(60_000));
  expect(screen.getByRole('alert')).toHaveTextContent(/reselect your role/i);

  fireEvent.click(screen.getByRole('button', { name: /dismiss error/i }));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('shows a bounded retry wait without rendering the server message', () => {
  useSessionStore.getState().setCommunicationError({
    kind: 'rate-limited',
    code: 'resource-exhausted',
    message: 'private limiter details',
    retryAfterSeconds: 60,
  });

  render(<CommunicationError />);

  expect(screen.getByRole('alert')).toHaveTextContent(
    'This session is receiving too many requests. Wait for the displayed interval, then retry.',
  );
  expect(screen.getByRole('alert')).toHaveTextContent('Try again in about 60 seconds.');
  expect(screen.getByRole('alert')).not.toHaveTextContent('private limiter details');
});

// #659 (typography review 4, mn-3): the session service stores a refusal already
// normalised, so the notice must keep its reason-specific copy instead of
// normalising it again without the server's details.
it('shows the stored reason-specific refusal, not generic phase guidance', () => {
  useSessionStore.getState().setCommunicationError(normalizeCommandError({
    code: 'functions/failed-precondition',
    message: 'server text',
    details: { commandError: 'invalid-phase', reason: 'pursuit-emergency-window', pausedShipIds: ['icebreaker'] },
  }));
  render(<CommunicationError />);

  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent(
    'Gameplay is paused while the facilitator decides whether to offer an emergency jump to the part of the fleet with the Icebreaker.',
  );
  expect(alert).not.toHaveTextContent('This command is unavailable during the current phase');
});
