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

// #692: a rate-limit wait outlasts the usual 6 s notice. The wait line stays up
// until the server's retry time passes (or recovery clears it), so the player
// is not left without it for half the wait.
it('keeps a rate-limit wait line up until its retry time passes', () => {
  useSessionStore.getState().setCommunicationError({
    kind: 'rate-limited',
    code: 'resource-exhausted',
    message: 'private limiter details',
    retryAfterSeconds: 40,
  });
  render(<CommunicationError />);

  act(() => vi.advanceTimersByTime(39_000));
  expect(screen.getByRole('alert')).toHaveTextContent('Try again in about 40 seconds.');

  act(() => vi.advanceTimersByTime(1_000));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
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
    'Gameplay is paused for the whole fleet while the facilitator makes a ruling.',
  );
  expect(alert).not.toHaveTextContent('This command is unavailable during the current phase');
});
