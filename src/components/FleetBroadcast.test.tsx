import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import FleetBroadcast from './FleetBroadcast';

const renderTicker = vi.hoisted(() => vi.fn(() => null));

const TURN_ZERO_ATC_TEXT = 'AIRSPACE CONTROL // AIRSPACE CLOSED';
const TURN_ONE_AIRSPACE_TEXT = 'AIRSPACE CONTROL // AIRSPACE CLOSED';

vi.mock('./FleetTicker', () => ({ default: renderTicker }));

beforeEach(() => {
  renderTicker.mockClear();
  sessionStorage.clear();
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'u1', createdAt: '', updatedAt: '' },
    { uid: 'u1', sessionId: 's1', displayName: 'Admiral', role: 'player', seatId: null, activeConsoleRoleId: 'admiral', joinedAt: '' },
  );
});

afterEach(() => {
  vi.useRealTimers();
});

it('does not rebuild the persistent ticker for seat-only snapshots', () => {
  render(<FleetBroadcast />);
  expect(renderTicker).toHaveBeenCalledTimes(1);
  renderTicker.mockClear();

  act(() => useSessionStore.getState().setSeats([{
    id: 'seat-1', sessionId: 's1', label: 'Bridge', factionId: null,
    status: 'open', holderUid: null, claimedAt: null,
  }]));

  expect(renderTicker).not.toHaveBeenCalled();
});

it('passes the authoritative current identity and queued precedence to the ticker', () => {
  useSessionStore.getState().setIdentity(
    {
      id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'u1',
      createdAt: '', updatedAt: '',
      fleetTicker: {
        revision: 7,
        nextSequence: 3,
        replayCursor: 3,
        current: {
          id: 's1:fleet-ticker:3', sequence: 3, source: 'admiral', priority: 80,
          text: 'ICSN ADMIRAL // RED ALERT', tone: 'danger', gap: 'standard',
          createdAt: '2026-09-12T13:00:00.000Z',
        },
        queued: [{
          id: 's1:fleet-ticker:2', sequence: 2, source: 'press', priority: 20,
          text: 'SNN // REPORT', tone: 'normal', gap: 'long',
          createdAt: '2026-09-12T12:59:00.000Z',
        }],
        draining: [],
        dismissed: [],
      },
    },
    { uid: 'u1', sessionId: 's1', displayName: 'Admiral', role: 'player', seatId: null,
      activeConsoleRoleId: 'admiral', joinedAt: '' },
  );

  render(<FleetBroadcast />);
  const props = (renderTicker.mock.calls[0] as unknown[] | undefined)?.[0] as {
    message?: { id: string; pressText?: string; serverAuthoritative?: boolean };
    queue?: readonly { id: string; serverAuthoritative?: boolean }[];
    fallback?: { id: string; serverAuthoritative?: boolean };
  };
  expect(props.message).toMatchObject({
    id: 's1:fleet-ticker:3', serverAuthoritative: true,
  });
  expect(props.message).not.toHaveProperty('pressText');
  expect(props.fallback).toEqual(props.queue?.[0]);
  expect(props.queue).toMatchObject([
    { id: 's1:fleet-ticker:2', serverAuthoritative: true },
  ]);
});

it('shows server-owned Turn 0 ATC before Press publishes and follows the Turn 1 transition', () => {
  const turnZeroSession = {
    id: 's1', name: 'Table', joinCode: '1234', phase: 'lobby' as const, ownerUid: 'u1',
    currentTurn: 0, createdAt: '', updatedAt: '',
    fleetTicker: {
      revision: 1, nextSequence: 1, replayCursor: 1,
      current: {
        id: 's1:fleet-ticker:1', sequence: 1, source: 'automatic' as const,
        priority: 30, sourceId: 'turn-zero-atc', text: TURN_ZERO_ATC_TEXT,
        tone: 'normal' as const, gap: 'long' as const, createdAt: '2026-09-13T16:00:00.000Z',
      },
      queued: [], draining: [], dismissed: [],
    },
  };
  const member = {
    uid: 'u1', sessionId: 's1', displayName: 'Admiral', role: 'player' as const,
    seatId: null, activeConsoleRoleId: null, joinedAt: '',
  };
  useSessionStore.getState().setIdentity(turnZeroSession, member);

  render(<FleetBroadcast />);
  const turnZeroProps = (renderTicker.mock.calls.at(-1) as unknown[] | undefined)?.[0] as {
    message?: { id: string; text: string; serverAuthoritative?: boolean };
  };
  expect(turnZeroProps.message).toMatchObject({
    id: 's1:fleet-ticker:1', text: TURN_ZERO_ATC_TEXT, serverAuthoritative: true,
  });
  expect(turnZeroProps.message?.text).not.toContain('IRIS');

  act(() => useSessionStore.getState().setIdentity({
    ...turnZeroSession,
    phase: 'active',
    currentTurn: 1,
    fleetTicker: {
      revision: 2, nextSequence: 2, replayCursor: 2,
      current: {
        id: 's1:fleet-ticker:2', sequence: 2, source: 'automatic' as const,
        priority: 40, sourceId: 'airspace:1:restricted', text: TURN_ONE_AIRSPACE_TEXT,
        tone: 'normal' as const, gap: 'long' as const, createdAt: '2026-09-13T16:01:00.000Z',
      },
      queued: [], draining: [], dismissed: [],
    },
  }, member));

  const turnOneProps = (renderTicker.mock.calls.at(-1) as unknown[] | undefined)?.[0] as {
    message?: { id: string; text: string; priority?: number; passes?: number; serverAuthoritative?: boolean };
    fallback?: { id: string; text: string; priority?: number; passes?: number };
  };
  expect(turnOneProps.message).toMatchObject({
    id: 's1:fleet-ticker:2', text: TURN_ONE_AIRSPACE_TEXT,
    priority: 50, passes: 1, serverAuthoritative: true,
  });
  expect(turnOneProps.fallback).toMatchObject({
    id: 's1:fleet-ticker:2:standing', text: TURN_ONE_AIRSPACE_TEXT, priority: 30,
  });
  expect(turnOneProps.fallback).not.toHaveProperty('passes');
  expect(turnOneProps.message?.text).not.toContain('IRIS');
});

it('does not resurrect legacy copy after an authoritative stream is empty', () => {
  useSessionStore.getState().setIdentity(
    {
      id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'u1',
      createdAt: '', updatedAt: '',
      pressDispatch: {
        revision: 1,
        dispatches: [{ id: 'press-1', text: 'SNN // OLD COPY' }],
      },
      fleetTicker: {
        revision: 8,
        nextSequence: 4,
        replayCursor: 4,
        current: null,
        queued: [],
        draining: [],
        dismissed: [{
          id: 's1:fleet-ticker:4', sequence: 4, revision: 8,
          dismissedAt: '2026-09-12T13:00:00.000Z',
        }],
      },
    },
    { uid: 'u1', sessionId: 's1', displayName: 'Admiral', role: 'player', seatId: null,
      activeConsoleRoleId: 'admiral', joinedAt: '' },
  );

  render(<FleetBroadcast />);
  const props = (renderTicker.mock.calls[0] as unknown[] | undefined)?.[0] as Record<string, unknown>;
  expect(props.message).toMatchObject({
    text: 'AIRSPACE CONTROL // AWAITING DISPATCH',
  });
  expect(JSON.stringify(props)).not.toContain('OLD COPY');
});


it('keeps a neutral ticker present before the first server dispatch arrives', () => {
  render(<FleetBroadcast />);
  const props = (renderTicker.mock.calls[0] as unknown[])[0] as {
    message: { text: string };
  };
  expect(props.message.text).toBe('AIRSPACE CONTROL // AWAITING DISPATCH');
});

it.each([undefined, {
  revision: 0, nextSequence: 0, replayCursor: 0,
  current: null, queued: [], draining: [], dismissed: [],
}])('does not rebuild historical Press or ATC copy from a pending stream (%j)', (fleetTicker) => {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    currentTurn: 1,
    ...(fleetTicker ? { fleetTicker } : {}),
    pressDispatch: { revision: 2, dispatches: [{ id: 'old-news', text: 'OLD PRESS COPY' }] },
    turnPhase: {
      turn: 1,
      teamPhaseEndsAt: '2026-09-13T12:05:00.000Z',
      openAirspaceEndsAt: '2026-09-13T12:25:00.000Z',
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
    },
    fleetRedAlert: { active: false, revision: 4 },
  });
  render(<FleetBroadcast />);
  const props = (renderTicker.mock.calls[0] as unknown[])[0];
  expect(props).toMatchObject({ message: { text: 'AIRSPACE CONTROL // AWAITING DISPATCH' } });
  expect(JSON.stringify(props)).not.toMatch(/OLD PRESS COPY|AIRSPACE OPEN|STAND DOWN/);
});


it('never paints a stale queued ATC state from a cached snapshot', () => {
  const state = useSessionStore.getState();
  const atc = (sequence: number, sourceId: string, text: string) => ({
    id: `s1:fleet-ticker:${sequence}`, sequence, source: 'automatic' as const,
    priority: 40, sourceId, text, tone: 'normal' as const, gap: 'long' as const,
    createdAt: '2026-09-13T16:00:00.000Z',
  });
  state.setSession({
    ...state.session!, currentTurn: 2,
    turnPhase: {
      turn: 2, teamPhaseEndsAt: '2026-09-13T16:05:00.000Z',
      openAirspaceEndsAt: '2026-09-13T16:25:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
    fleetTicker: {
      revision: 3, nextSequence: 2, replayCursor: 2,
      current: atc(1, 'airspace:1:lifted', 'AIRSPACE CONTROL // AIRSPACE OPEN'),
      queued: [atc(2, 'airspace:2:restricted', 'AIRSPACE CONTROL // AIRSPACE CLOSED // OLD LOCKDOWN COPY')],
      draining: [], dismissed: [],
    },
  });
  render(<FleetBroadcast />);
  const props = (renderTicker.mock.calls[0] as unknown[])[0] as { message: { text: string } };
  expect(props.message.text).toBe('AIRSPACE CONTROL // AIRSPACE CLOSED');
  expect(JSON.stringify(props)).not.toMatch(/AIRSPACE OPEN|OLD LOCKDOWN COPY/);
});

const OPEN_WINDOW_ENDS_AT = '2026-09-13T16:25:00.000Z';
const AIRSPACE_CLOSED_TEXT = 'AIRSPACE CONTROL // AIRSPACE CLOSED';

function showCycleOneAirspace(options: {
  readonly now: string;
  readonly sourceId: 'airspace:1:restricted' | 'airspace:1:lifted' | 'wolf-attack-airspace-reopened:1';
  readonly text: string;
  readonly paused?: boolean;
  readonly queuedClosed?: boolean;
}) {
  vi.useFakeTimers({ now: Date.parse(options.now) });
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    currentTurn: 1,
    turnPhase: {
      turn: 1,
      teamPhaseEndsAt: '2026-09-13T16:05:00.000Z',
      openAirspaceEndsAt: OPEN_WINDOW_ENDS_AT,
      airspace: { state: 'lifted', tickerActive: true, pressAccess: true },
      ...(options.paused
        ? { timerPause: { window: 'open' as const, remainingMs: 60_000, pausedAt: '2026-09-13T16:24:00.000Z' } }
        : {}),
    },
    fleetTicker: {
      revision: 5, nextSequence: 4, replayCursor: 4,
      current: {
        id: 's1:fleet-ticker:4', sequence: 4, source: 'automatic' as const,
        priority: 50, passCount: 1, sourceId: options.sourceId, text: options.text,
        tone: 'normal' as const, gap: 'long' as const, createdAt: '2026-09-13T16:00:00.000Z',
      },
      queued: options.queuedClosed ? [{
        id: 's1:fleet-ticker:5', sequence: 5, source: 'automatic' as const,
        priority: 50, passCount: 1, sourceId: 'airspace:1:restricted', text: AIRSPACE_CLOSED_TEXT,
        tone: 'normal' as const, gap: 'long' as const, createdAt: '2026-09-13T16:25:00.000Z',
      }] : [],
      draining: [], dismissed: [],
    },
  });
  render(<FleetBroadcast />);
}

function lastTickerText(): string | undefined {
  const props = (renderTicker.mock.calls.at(-1) as unknown[] | undefined)?.[0] as
    { message?: { text: string } } | undefined;
  return props?.message?.text;
}

it('says AIRSPACE CLOSED once a lifted window has passed its deadline and the server closed it', () => {
  showCycleOneAirspace({
    now: '2026-09-13T16:26:00.000Z',
    sourceId: 'airspace:1:restricted',
    text: AIRSPACE_CLOSED_TEXT,
  });
  expect(lastTickerText()).toBe(AIRSPACE_CLOSED_TEXT);
});

it('switches an on-screen ticker to AIRSPACE CLOSED when its own clock reaches the deadline', () => {
  showCycleOneAirspace({
    now: '2026-09-13T16:24:30.000Z',
    sourceId: 'airspace:1:restricted',
    text: AIRSPACE_CLOSED_TEXT,
  });
  expect(lastTickerText()).not.toBe(AIRSPACE_CLOSED_TEXT);

  act(() => { vi.advanceTimersByTime(30_000); });

  expect(lastTickerText()).toBe(AIRSPACE_CLOSED_TEXT);
});

it.each([
  ['inside the open window', { now: '2026-09-13T16:20:00.000Z' }],
  ['while the cycle clock is paused past the deadline', { now: '2026-09-13T16:40:00.000Z', paused: true }],
])('keeps AIRSPACE OPEN %s', (_label, clock) => {
  const openText = 'AIRSPACE CONTROL // AIRSPACE OPEN';
  showCycleOneAirspace({ ...clock, sourceId: 'airspace:1:lifted', text: openText });
  expect(lastTickerText()).toBe(openText);

  act(() => { vi.advanceTimersByTime(60_000); });

  expect(lastTickerText()).toBe(openText);
});

it('keeps a reopened AIRSPACE OPEN repeating inside the window after its first pass', () => {
  const openText = 'AIRSPACE CONTROL // AIRSPACE OPEN';
  showCycleOneAirspace({
    now: '2026-09-13T16:20:00.000Z',
    sourceId: 'wolf-attack-airspace-reopened:1',
    text: openText,
  });
  const props = (renderTicker.mock.calls.at(-1) as unknown[])[0] as {
    fallback?: { text: string; passes?: number };
  };
  expect(props.fallback?.text).toBe(openText);
  expect(props.fallback).not.toHaveProperty('passes');
});

it('replaces a reopened AIRSPACE OPEN with AIRSPACE CLOSED once the window deadline passes', () => {
  showCycleOneAirspace({
    now: '2026-09-13T16:26:00.000Z',
    sourceId: 'wolf-attack-airspace-reopened:1',
    text: 'AIRSPACE CONTROL // AIRSPACE OPEN',
    queuedClosed: true,
  });
  const props = (renderTicker.mock.calls.at(-1) as unknown[])[0];
  expect(lastTickerText()).toBe(AIRSPACE_CLOSED_TEXT);
  expect(JSON.stringify(props)).not.toContain('AIRSPACE OPEN');
});
