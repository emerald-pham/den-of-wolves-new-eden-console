import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import CommunicationError from './CommunicationError';
import { normalizeCommandError, resumeRateLimitedNotice } from '@/lib/commandErrors';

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

// #692: the resume wait outlasts the usual 6 s notice. Its line is kept current by the paced
// retries and says the console reconnects by itself, so it stays up until the server's retry
// time passes (or recovery clears it). Review R2: only that notice; the case first asserted a
// generic rate-limit line, which would sit frozen for the whole wait.
it('keeps the resume wait line up until its retry time passes', () => {
  useSessionStore.getState().setCommunicationError(resumeRateLimitedNotice({ details: { retryAfterSeconds: 40 } }));
  render(<CommunicationError />);

  act(() => vi.advanceTimersByTime(39_000));
  expect(screen.getByRole('alert')).toHaveTextContent('Reconnecting in about 40 seconds.');

  act(() => vi.advanceTimersByTime(1_000));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

// Review R2: a command's rate-limit notice is set once, so its "Try again in about N seconds."
// is not kept current; it keeps the usual 6 s life.
it('clears a command rate-limit notice after the usual 6 s', () => {
  useSessionStore.getState().setCommunicationError(normalizeCommandError({
    code: 'functions/resource-exhausted',
    details: { commandError: 'rate-limited', retryAfterSeconds: 40 },
  }));
  render(<CommunicationError />);

  act(() => vi.advanceTimersByTime(5_000));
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

// #692 copy nit: on a live view the resume wait names "this console" once. The notice's body already says this
// console reconnects by itself, so the live line does not open with "This console" again.
it('names this console once in the resume wait on a live view', () => {
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'gm', pressEnabled: true,
      pressAvailabilityRevision: 0, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' } as never,
    { uid: 'u1', sessionId: 's1', displayName: 'Player', role: 'player', seatId: null, connectionGeneration: 1,
      joinedAt: '2026-01-01T00:00:00.000Z' } as never,
  );
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setCommunicationError(resumeRateLimitedNotice({ details: { retryAfterSeconds: 40 } }));
  render(<CommunicationError />);

  const text = screen.getByRole('alert').textContent ?? '';
  expect(text).toMatch(/stays in session, so no reload is needed\. The wait ends in about 40 seconds\./);
  expect(text.match(/this console/gi)).toHaveLength(1);
});

// 0.6.3 review N6: the last second of a wait reads "about 1 second", not "about 1 seconds", on every wait line.
it('says "1 second" in the singular on each wait line', () => {
  useSessionStore.getState().setCommunicationError(normalizeCommandError({
    code: 'functions/resource-exhausted',
    details: { commandError: 'rate-limited', retryAfterSeconds: 1 },
  }));
  const { unmount } = render(<CommunicationError />);
  expect(screen.getByRole('alert')).toHaveTextContent(/Try again in about 1 second\./);
  unmount();

  // The resume wait counts down to its retry time; in its last second the line reads the singular.
  // As the session service builds it: the registered notice itself, with its retry time added.
  const waitNotice = () => Object.assign(
    resumeRateLimitedNotice({ details: { retryAfterSeconds: 3 } }), { retryAt: Date.now() + 3_000 },
  );
  act(() => useSessionStore.getState().setCommunicationError(waitNotice()));
  const cold = render(<CommunicationError />);
  expect(screen.getByRole('alert')).toHaveTextContent('Reconnecting in about 3 seconds.');
  act(() => vi.advanceTimersByTime(2_500));
  expect(screen.getByRole('alert')).toHaveTextContent(/Reconnecting in about 1 second\./);
  cold.unmount();

  act(() => {
    useSessionStore.getState().setIdentity(
      { id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'gm', pressEnabled: true,
        pressAvailabilityRevision: 0, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' } as never,
      { uid: 'u1', sessionId: 's1', displayName: 'Player', role: 'player', seatId: null, connectionGeneration: 1,
        joinedAt: '2026-01-01T00:00:00.000Z' } as never,
    );
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setCommunicationError(waitNotice());
  });
  render(<CommunicationError />);
  act(() => vi.advanceTimersByTime(2_500));
  expect(screen.getByRole('alert')).toHaveTextContent(/The wait ends in about 1 second\./);
});

// #692 N8 (692-A2): the reselect instruction never clears by itself, so on a view that is not live it hides the resume
// wait for the whole wait. Under the instruction, the view now says how many seconds remain until the app reconnects,
// counting down from the server's retry time, which the store holds. Nothing else of the instruction changes.
const showMember = (connection: 'offline' | 'live') => {
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'gm', pressEnabled: true,
      pressAvailabilityRevision: 0, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' } as never,
    { uid: 'u1', sessionId: 's1', displayName: 'Player', role: 'player', seatId: null, connectionGeneration: 1,
      joinedAt: '2026-01-01T00:00:00.000Z' } as never,
  );
  useSessionStore.getState().setConnection(connection);
  useSessionStore.getState().setSessionSnapshotFreshness(connection === 'live' ? 'server' : 'cache');
};
const reselect = () => normalizeCommandError({
  code: 'functions/permission-denied', details: { commandError: 'station-selection-required' },
});

it('counts down the reconnect wait under the reselect instruction on a view that is not live', () => {
  showMember('offline');
  useSessionStore.setState({ resumeRateLimitHold: { sessionId: 's1', uid: 'u1', retryAtMs: Date.now() + 3_000,
    requestGeneration: 1 } } as never);
  useSessionStore.getState().setCommunicationError(reselect());
  render(<CommunicationError />);

  const alert = () => screen.getByRole('alert');
  expect(alert()).toHaveTextContent(/reselect your role/i);
  expect(alert()).toHaveTextContent('Reconnecting in about 3 seconds.');
  act(() => vi.advanceTimersByTime(1_000));
  expect(alert()).toHaveTextContent('Reconnecting in about 2 seconds.');
  act(() => vi.advanceTimersByTime(1_500));
  expect(alert()).toHaveTextContent(/Reconnecting in about 1 second\./);
  // At the retry time the app sends the reclaiming resume; the line goes and the instruction stays.
  act(() => vi.advanceTimersByTime(500));
  expect(alert()).toHaveTextContent(/reselect your role/i);
  expect(alert()).not.toHaveTextContent(/Reconnecting in about/);
});

// Pin (#692 N8): the seconds line is only for a view that is not live, and only for this member's own hold.
it('adds no reconnect wait under the reselect instruction on a live view, or for a hold of another member', () => {
  showMember('live');
  useSessionStore.setState({ resumeRateLimitHold: { sessionId: 's1', uid: 'u1', retryAtMs: Date.now() + 30_000,
    requestGeneration: 1 } } as never);
  useSessionStore.getState().setCommunicationError(reselect());
  const live = render(<CommunicationError />);
  expect(screen.getByRole('alert')).toHaveTextContent(/reselect your role/i);
  expect(screen.getByRole('alert')).not.toHaveTextContent(/Reconnecting in about|The wait ends/);
  live.unmount();

  act(() => {
    showMember('offline');
    useSessionStore.setState({ resumeRateLimitHold: { sessionId: 's1', uid: 'u-other', retryAtMs: Date.now() + 30_000,
      requestGeneration: 1 } } as never);
    useSessionStore.getState().setCommunicationError(reselect());
  });
  render(<CommunicationError />);
  expect(screen.getByRole('alert')).toHaveTextContent(/reselect your role/i);
  expect(screen.getByRole('alert')).not.toHaveTextContent(/Reconnecting in about/);
});

// #692 B5 (0.6.3 review W3b): a notice's life timer clears only that notice. A newer notice raised just before the old
// timer fires (in one batch, before React's effect cleanup) stays up.
it('leaves a newer notice up when the old notice\'s life ends', () => {
  useSessionStore.getState().setCommunicationError({
    code: 'failed-precondition', message: 'That GM instance is already gone.',
  });
  render(<CommunicationError />);
  act(() => vi.advanceTimersByTime(5_999));

  act(() => {
    useSessionStore.getState().setCommunicationError(reselect());
    vi.advanceTimersByTime(1);
  });
  expect(screen.getByRole('alert')).toHaveTextContent(/reselect your role/i);
});

// Pin (#692 F5, mutant LIFE-FIXED): the resume wait notice ends at its retry time even when the reclaiming resume is
// slow to answer and nothing else clears it. A life fixed at the usual 6 s, or at the wait given when the notice was
// raised, would keep a "reconnects automatically" line up after the wait is over.
it('ends the resume wait notice at its retry time when the reclaim is slow', () => {
  useSessionStore.getState().setCommunicationError(Object.assign(
    resumeRateLimitedNotice({ details: { retryAfterSeconds: 3 } }), { retryAt: Date.now() + 3_000 },
  ));
  render(<CommunicationError />);

  act(() => vi.advanceTimersByTime(2_999));
  expect(screen.getByRole('alert')).toHaveTextContent(/Reconnecting in about 1 second\./);
  act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

// Pin (0.6.4 lane 3 risk review S2a, mutant RV-HOLD-LINE-ANY-SESSION): the seconds line counts only the shown session's
// hold. A hold left from another session (it outlives a leave) holds back none of this session's resumes.
it('adds no reconnect wait under the reselect instruction for a hold of another session', () => {
  showMember('offline');
  useSessionStore.setState({ resumeRateLimitHold: { sessionId: 's-other', uid: 'u1', retryAtMs: Date.now() + 30_000,
    requestGeneration: 1 } } as never);
  useSessionStore.getState().setCommunicationError(reselect());
  render(<CommunicationError />);
  expect(screen.getByRole('alert')).toHaveTextContent(/reselect your role/i);
  expect(screen.getByRole('alert')).not.toHaveTextContent(/Reconnecting in about/);
});

// Pin (0.6.4 lane 3 risk review S2b, mutant RV-B5-KIND-COMPARE; 0.6.3 W3b): a second rate-limited notice raised just
// before the first one's life ends stays up for its own wait. A clear that compared kinds would take it down too.
it('leaves a second rate-limited notice up when the first one\'s life ends', () => {
  useSessionStore.getState().setCommunicationError(Object.assign(
    resumeRateLimitedNotice({ details: { retryAfterSeconds: 3 } }), { retryAt: Date.now() + 3_000 },
  ));
  render(<CommunicationError />);
  act(() => vi.advanceTimersByTime(2_999));

  act(() => {
    useSessionStore.getState().setCommunicationError(Object.assign(
      resumeRateLimitedNotice({ details: { retryAfterSeconds: 5 } }), { retryAt: Date.now() + 5_001 },
    ));
    vi.advanceTimersByTime(1);
  });
  expect(screen.getByRole('alert')).toHaveTextContent(/Reconnecting in about 5 seconds\./);
});
