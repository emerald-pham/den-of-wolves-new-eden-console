import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';
import { useSessionStore } from '@/store/useSessionStore';
import { subscribeSessionState } from '@/lib/firestore';
import AegisConsoleWorkspace from './AegisConsoleWorkspace';
import AirspaceControl from './AirspaceControl';
import EmergencyTimerPauseControl from './EmergencyTimerPauseControl';
import FleetBroadcast from './FleetBroadcast';
import FleetAlertControl from './FleetAlertControl';
import TurnStartAnnouncement from './TurnStartAnnouncement';
import { DradisAirspaceTimer } from './TurnPhaseTimer';
import type { FleetTickerMessage, FleetTickerState } from '@/types/game';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
const firestoreMocks = vi.hoisted(() => ({
  onSnapshot: vi.fn(),
}));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_database: unknown, path: string) => ({ path })),
  connectFirestoreEmulator: vi.fn(),
  doc: vi.fn((_database: unknown, path: string) => ({ path })),
  getDocFromServer: vi.fn(),
  getFirestore: vi.fn(() => ({})),
  onSnapshot: firestoreMocks.onSnapshot,
  orderBy: vi.fn(),
  limit: vi.fn(),
  query: vi.fn((_collection: unknown) => _collection),
  where: vi.fn(),
}));
vi.mock('@/lib/firebase', () => ({ app: vi.fn(() => ({})) }));
vi.mock('@/lib/firebaseConfig', () => ({
  emulatorPorts: { firestore: 8080 },
  useEmulators: false,
}));
let transport: InMemoryCommandTransport;
function renderWithCommands(ui: ReactElement) {
  return render(<CommandClientContext.Provider value={createCommandClient(transport)}>{ui}</CommandClientContext.Provider>);
}
async function expectAlertSent(fields: Readonly<Record<string, unknown>>) {
  await waitFor(() => expect(transport.calls).toContainEqual({ callable: 'setFleetRedAlert',
    payload: { sessionId: 's1', requestId: expect.any(String), ...fields } }));
}

function tickerMessage(overrides: Partial<FleetTickerMessage> = {}): FleetTickerMessage {
  return {
    id: 's1:fleet-ticker:1',
    sequence: 1,
    source: 'automatic',
    priority: 40,
    text: 'AIRSPACE CONTROL // AIRSPACE CLOSED // AIRSPACE LOCKDOWN, ALL CREW MUST RETURN TO ORIGIN SHIPS / STAY IN THEIR ORIGIN SHIPS // SHUTTLES MUST STAY AT CURRENT LOCATION.',
    tone: 'normal',
    gap: 'long',
    createdAt: '2026-09-06T12:00:00.000Z',
    ...overrides,
  };
}

function tickerState(current: FleetTickerMessage | null, revision: number, queued: readonly FleetTickerMessage[] = []): FleetTickerState {
  const nextSequence = Math.max(current?.sequence ?? 0, ...queued.map((entry) => entry.sequence));
  return {
    revision,
    nextSequence,
    replayCursor: nextSequence,
    current,
    queued,
    draining: [],
    dismissed: [],
  };
}
beforeEach(() => {
  // The server replies with the new alert state, which carries no request id.
  transport = createInMemoryCommandTransport((_callable, payload) => ({ active: payload.active, revision: 1 }));
  useSessionStore.getState().reset(); sessionStorage.clear();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'u1', createdAt: '', updatedAt: '' },
    { uid: 'u1', sessionId: 's1', displayName: 'Admiral', role: 'player', seatId: null, activeConsoleRoleId: 'admiral', joinedAt: '' });
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});
afterEach(() => vi.useRealTimers());

function ReconnectedPhaseSurface() {
  const phase = useSessionStore((state) => state.session?.turnPhase);
  const connection = useSessionStore((state) => state.connection);
  return <>
    <DradisAirspaceTimer phase={phase} />
    <EmergencyTimerPauseControl phase={phase} connection={connection} />
    <AirspaceControl />
  </>;
}

it('runs the Admiral command, waits for authority, then offers stand down', async () => {
  renderWithCommands(<><FleetAlertControl /><FleetBroadcast /></>);
  expect(screen.getByRole('status', { name: 'AIRSPACE CONTROL // AWAITING DISPATCH' })).toBeVisible();
  expect(screen.getByRole('region', { name: 'FLEETWIDE RED ALERT' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'RAISE FLEETWIDE RED ALERT' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'OPEN RED ALERT COMMAND COVER' }));
  expect(screen.getByRole('button', { name: 'RAISE FLEETWIDE RED ALERT' })).toHaveTextContent('STAND UP');
  fireEvent.click(screen.getByRole('button', { name: 'RAISE FLEETWIDE RED ALERT' }));
  await expectAlertSent({ active: true, expectedRevision: 0,
    text: 'RED ALERT // WOLF ATTACK IMMINENT ALL HANDS TO BATTLE STATIONS. NON-CREW MUST SHELTER IN PLACE UNTIL ALERT LIFTED' });
  expect(screen.queryByRole('status', { name: /WOLF ATTACK IMMINENT/ })).not.toBeInTheDocument();
  act(() => {
    const state = useSessionStore.getState();
    state.setSession({ ...state.session!, fleetRedAlert: { active: true, revision: 1 } });
  });
  expect(screen.getByRole('status', {
    name: 'ICSN ADMIRAL // RED ALERT // WOLF ATTACK IMMINENT ALL HANDS TO BATTLE STATIONS. NON-CREW MUST SHELTER IN PLACE UNTIL ALERT LIFTED',
  })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'OPEN RED ALERT COMMAND COVER' }));
  fireEvent.click(screen.getByRole('button', { name: 'STAND DOWN' }));
  await expectAlertSent({ active: false, expectedRevision: 1 });
});

it('keeps entitled Admiral alert controls independent of the Iris gate', () => {
  const state = useSessionStore.getState();
  state.setSession({ ...state.session!, currentTurn: 0 });
  render(<FleetAlertControl />);

  expect(screen.getByRole('textbox', { name: 'ALERT MESSAGE' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'OPEN RED ALERT COMMAND COVER' })).toBeEnabled();
  expect(screen.queryByText('FLEET COMMAND // TURN 0 // AWAITING IRIS AUTHENTICATION')).not.toBeInTheDocument();
});

it('does not expose historical Admiral authority after a replacement assignment', () => {
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, replacementRoleId: 'doctor', activeConsoleRoleId: 'admiral',
  });
  render(<FleetAlertControl />);

  expect(screen.queryByRole('region', { name: 'FLEETWIDE RED ALERT' })).not.toBeInTheDocument();
});
it('shows the latest press dispatch while no alert is active', () => {
  act(() => {
    const state = useSessionStore.getState();
    const press = tickerMessage({
      id: 's1:fleet-ticker:1', sequence: 1, source: 'press', priority: 20,
      sourceId: 'dispatch-1', text: 'SNN // Convoy arrival confirmed',
    });
    state.setSession({
      ...state.session!,
      pressDispatch: {
        dispatches: [{ id: 'dispatch-1', text: 'Convoy arrival confirmed' }],
        revision: 1,
      },
      fleetTicker: tickerState(press, 1),
    });
  });
  render(<FleetBroadcast />);
  expect(screen.getByRole('status', { name: 'SNN // Convoy arrival confirmed' })).toBeVisible();
});

it('does not invent an Iris lockout bulletin for a legacy Turn 0 snapshot', () => {
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, currentTurn: 0,
  }));
  render(<FleetBroadcast />);
  expect(screen.queryByRole('status', { name: /consoles locked out/i })).not.toBeInTheDocument();
});

it('drops a persisted obsolete Iris notice without hiding a queued legitimate dispatch', () => {
  const message = {
    id: 'old-iris', sequence: 1, source: 'automatic' as const, sourceId: 'turn-zero', priority: 10,
    text: 'AEGIS // CONSOLES LOCKED OUT UNTIL IRIS AUTHENTICATION IS COMPLETE',
    tone: 'normal' as const, gap: 'long' as const, createdAt: '2026-09-01T12:00:00.000Z',
  };
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, currentTurn: 0,
    fleetTicker: { revision: 2, nextSequence: 2, replayCursor: 0, current: message,
      queued: [{ ...message, id: 'news', sequence: 2, source: 'press', sourceId: 'news', text: 'SNN // Convoy arrival confirmed' }],
      draining: [message], dismissed: [],
    },
  }));
  render(<FleetBroadcast />);
  expect(screen.queryByRole('status', { name: /consoles locked out/i })).not.toBeInTheDocument();
  expect(screen.getByRole('status', { name: 'SNN // Convoy arrival confirmed' })).toBeVisible();
});

it('posts the current airspace window as a compact looping Airspace Control bulletin', () => {
  act(() => {
    const state = useSessionStore.getState();
    const now = new Date(Date.now());
    const airspace = tickerMessage({
      id: 's1:fleet-ticker:1', sequence: 1, source: 'automatic', priority: 40,
      sourceId: 'airspace:1:restricted',
    });
    state.setSession({
      ...state.session!,
      currentTurn: 1,
      turnPhase: {
        turn: 1,
        teamPhaseEndsAt: new Date(now.getTime() + 10 * 60_000).toISOString(),
        openAirspaceEndsAt: new Date(now.getTime() + 30 * 60_000).toISOString(),
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      },
      fleetTicker: tickerState(airspace, 1),
    } as never);
  });
  const { container } = render(<FleetBroadcast />);

  expect(screen.getByRole('status', {
    name: 'AIRSPACE CONTROL // AIRSPACE CLOSED',
  })).toBeVisible();
  expect(container.querySelector('.fleet-ticker')).toHaveAttribute('data-gap', 'long');
  act(() => {
    const state = useSessionStore.getState();
    const press = tickerMessage({
      id: 's1:fleet-ticker:2', sequence: 2, source: 'press', priority: 20,
      sourceId: 'dispatch-1', text: 'SNN // Convoy arrival confirmed',
    });
    state.setSession({
      ...state.session!,
      pressDispatch: {
        dispatches: [{ id: 'dispatch-1', text: 'SNN // Convoy arrival confirmed' }],
        revision: 1,
      },
      turnPhase: {
        ...state.session!.turnPhase!,
        airspace: { state: 'restricted', tickerActive: false, pressAccess: false },
      },
      fleetTicker: tickerState(press, 2),
    } as never);
  });

  expect(screen.getByRole('status', {
    name: 'SNN // Convoy arrival confirmed',
  })).toBeVisible();
});

it('queues an urgent alert after the standing tail without duplicating or losing it', () => {
  const airspaceId = 's1:fleet-ticker:1';
  const alertId = 's1:red-alert:1';
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    currentTurn: 1,
    turnPhase: {
      turn: 1,
      teamPhaseEndsAt: '2026-09-06T12:10:00.000Z',
      openAirspaceEndsAt: '2026-09-06T12:30:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
    fleetTicker: tickerState(tickerMessage({
      id: airspaceId, sequence: 1, source: 'automatic', priority: 50,
      sourceId: 'airspace:1:restricted',
    }), 1),
  } as never));
  const view = render(<FleetBroadcast />);
  const standingGroups = [...view.container.querySelectorAll<HTMLElement>(
    `.fleet-ticker__group[data-message-id="${airspaceId}"]`,
  )];
  expect(standingGroups).toHaveLength(1);

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    fleetRedAlert: { active: true, revision: 1, text: 'urgent broadcast' },
    fleetTicker: tickerState(tickerMessage({
      id: alertId, sequence: 2, source: 'admiral', priority: 80,
      text: 'ICSN ADMIRAL // URGENT BROADCAST', tone: 'danger', gap: 'standard',
    }), 2),
  }));

  expect(screen.getByRole('status', { name: 'ICSN ADMIRAL // URGENT BROADCAST' })).toBeVisible();
  expect(view.container.querySelectorAll(
    `.fleet-ticker__group[data-message-id="${airspaceId}"]`,
  )).toHaveLength(1);
  expect(view.container.querySelectorAll(
    `.fleet-ticker__group[data-message-id="${alertId}"]`,
  )).toHaveLength(2);

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    turnPhase: {
      ...useSessionStore.getState().session!.turnPhase!,
      airspace: { state: 'restricted', tickerActive: false, pressAccess: false },
    },
  } as never));
  expect(view.container.querySelectorAll(
    `.fleet-ticker__group[data-message-id="${alertId}"]`,
  )).toHaveLength(2);

  standingGroups.forEach((group) => fireEvent.animationEnd(group));
  expect(view.container.querySelector(
    `.fleet-ticker__group[data-message-id="${airspaceId}"]`,
  )).not.toBeInTheDocument();
  expect(view.container.querySelectorAll(
    `.fleet-ticker__group[data-message-id="${alertId}"]`,
  )).toHaveLength(2);
  expect(screen.getByRole('status', { name: 'ICSN ADMIRAL // URGENT BROADCAST' })).toBeVisible();
});

it('rehydrates the live timer and permitted actions from the same server phase after reconnect', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-09T17:10:00.000Z'));
  const listeners: Array<{ path: string; callback: (snapshot: unknown) => void }> = [];
  firestoreMocks.onSnapshot.mockImplementation((
    target: { path: string },
    optionsOrCallback: object | ((snapshot: unknown) => void),
    callbackArg?: (snapshot: unknown) => void,
  ) => {
    const callback = typeof optionsOrCallback === 'function'
      ? optionsOrCallback as (snapshot: unknown) => void : callbackArg;
    if (!callback) throw new Error('Expected a Firestore snapshot callback.');
    listeners.push({ path: target.path, callback });
    return vi.fn();
  });
  const authoritativeSnapshot = {
    name: 'Table',
    joinCode: '1234',
    phase: 'active',
    currentTurn: 1,
    turnPhase: {
      turn: 1,
      teamPhaseEndsAt: '2026-09-09T17:15:00.000Z',
      openAirspaceEndsAt: '2026-09-09T17:30:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
    ownerUid: 'u1',
    createdAt: '2026-09-09T17:00:00.000Z',
    updatedAt: '2026-09-09T17:05:00.000Z',
  };
  const liftedSnapshot = {
    ...authoritativeSnapshot,
    updatedAt: '2026-09-09T17:06:00.000Z',
    turnPhase: {
      ...authoritativeSnapshot.turnPhase,
      teamPhaseEndsAt: '2026-09-09T17:05:00.000Z',
      airspace: { state: 'lifted' as const, tickerActive: true, pressAccess: false },
    },
  };
  const subscribeToAuthoritativeSession = () => {
    const start = listeners.length;
    const stop = subscribeSessionState('s1', 'u1', {
      onSession: (session) => useSessionStore.getState().setSession(session),
      onSessionFreshness: fresh => useSessionStore.getState().setSessionSnapshotFreshness(fresh?'server':'cache'),
      onPlayer: vi.fn(),
      onKicked: vi.fn(),
      onSeats: vi.fn(),
      onError: vi.fn(),
    });
    const sessionListener = listeners.slice(start).find(({ path }) => path === 'sessions/s1');
    if (!sessionListener) throw new Error('Expected the session Firestore listener.');
    return { stop, sessionListener };
  };

  const feed = (listener: { callback: (snapshot: unknown) => void }, data: typeof authoritativeSnapshot) => {
    act(() => {
      listener.callback({
        exists: () => true,
        id: 's1',
        data: () => data,
        metadata: { fromCache:false,hasPendingWrites:false },
      });
    });
  };

  const first = subscribeToAuthoritativeSession();
  feed(first.sessionListener, authoritativeSnapshot);
  const view = render(<><FleetBroadcast /><ReconnectedPhaseSurface /></>);
  expect(screen.getByRole('status', { name: 'Airspace closed // 05:00 remaining' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Disarm interlock // Pause timer' })).toBeEnabled();
  fireEvent.click(screen.getByText('Systems control'));
  expect(screen.getByRole('button', { name: 'Unlock airspace // Press' })).toBeEnabled();

  act(() => { vi.advanceTimersByTime(2 * 60_000); });
  expect(screen.getByRole('status', { name: 'Airspace closed // 03:00 remaining' })).toBeVisible();

  view.unmount();
  first.stop();
  listeners.length = 0;
  const reconnect = subscribeToAuthoritativeSession();
  feed(reconnect.sessionListener, authoritativeSnapshot);
  render(<><FleetBroadcast /><ReconnectedPhaseSurface /></>);

  expect(screen.getByRole('status', { name: 'Airspace closed // 03:00 remaining' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Disarm interlock // Pause timer' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Unlock airspace // Press' })).toBeEnabled();

  feed(reconnect.sessionListener, liftedSnapshot);
  expect(screen.getByRole('status', { name: 'Airspace open // 18:00 remaining' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Unlock airspace // Press' })).toBeDisabled();
  reconnect.stop();
});

it('rehydrates the latest turn transmission after reconnect without replaying its visual effect', () => {
  vi.useFakeTimers();
  const listeners: Array<{ path: string; callback: (snapshot: unknown) => void }> = [];
  firestoreMocks.onSnapshot.mockImplementation((
    target: { path: string },
    optionsOrCallback: object | ((snapshot: unknown) => void),
    callbackArg?: (snapshot: unknown) => void,
  ) => {
    const callback = typeof optionsOrCallback === 'function'
      ? optionsOrCallback as (snapshot: unknown) => void : callbackArg;
    if (!callback) throw new Error('Expected a Firestore snapshot callback.');
    listeners.push({ path: target.path, callback });
    return vi.fn();
  });
  const turnOneSnapshot = {
    name: 'Table',
    joinCode: '1234',
    phase: 'active',
    currentTurn: 1,
    turnPhase: {
      turn: 1,
      teamPhaseEndsAt: '2026-09-09T17:05:00.000Z',
      openAirspaceEndsAt: '2026-09-09T17:20:00.000Z',
      airspace: { state: 'restricted' as const, tickerActive: true, pressAccess: false },
    },
    ownerUid: 'u1',
    createdAt: '2026-09-09T17:00:00.000Z',
    updatedAt: '2026-09-09T17:01:00.000Z',
  };
  const turnTwoSnapshot = {
    ...turnOneSnapshot,
    currentTurn: 2,
    updatedAt: '2026-09-09T17:06:00.000Z',
    turnStartAnnouncement: { turn: 2, survivorPopulation: 237_000 },
    turnPhase: {
      ...turnOneSnapshot.turnPhase,
      turn: 2,
      teamPhaseEndsAt: '2026-09-09T17:10:00.000Z',
      openAirspaceEndsAt: '2026-09-09T17:25:00.000Z',
    },
  };
  const subscribeToAuthoritativeSession = () => {
    const start = listeners.length;
    const stop = subscribeSessionState('s1', 'u1', {
      onSession: (session) => useSessionStore.getState().setSession(session),
      onPlayer: vi.fn(),
      onKicked: vi.fn(),
      onSeats: vi.fn(),
      onError: vi.fn(),
    });
    const sessionListener = listeners.slice(start).find(({ path }) => path === 'sessions/s1');
    if (!sessionListener) throw new Error('Expected the session Firestore listener.');
    return { stop, sessionListener };
  };
  const feed = (listener: { callback: (snapshot: unknown) => void }, data: object) => {
    act(() => listener.callback({
      metadata: { fromCache: false },
      exists: () => true,
      id: 's1',
      data: () => data,
    }));
  };

  const first = subscribeToAuthoritativeSession();
  feed(first.sessionListener, turnOneSnapshot);
  const view = render(<TurnStartAnnouncement />);
  feed(first.sessionListener, turnTwoSnapshot);
  expect(screen.getByText('CYCLE 2')).toBeVisible();
  view.unmount();
  first.stop();
  listeners.length = 0;

  const reconnect = subscribeToAuthoritativeSession();
  feed(reconnect.sessionListener, turnTwoSnapshot);
  render(<TurnStartAnnouncement />);

  expect(useSessionStore.getState().session).toMatchObject({
    currentTurn: 2,
    turnStartAnnouncement: { turn: 2, survivorPopulation: 237_000 },
    turnPhase: { turn: 2 },
  });
  expect(screen.queryByText('CYCLE 2')).not.toBeInTheDocument();
  reconnect.stop();
});

it('broadcasts an emergency timer hold as a fleetwide Airspace Control bulletin', () => {
  act(() => {
    const state = useSessionStore.getState();
    state.setSession({
      ...state.session!,
      currentTurn: 2,
      turnPhase: {
        turn: 2,
        teamPhaseEndsAt: '2026-09-06T12:05:00.000Z',
        openAirspaceEndsAt: '2026-09-06T12:20:00.000Z',
        airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
        timerPause: {
          window: 'restricted',
          remainingMs: 180_000,
          pausedAt: '2026-09-06T12:02:00.000Z',
        },
      },
    } as never);
  });

  render(<FleetBroadcast />);

  expect(screen.getByRole('status', {
    name: 'AIRSPACE CONTROL // EMERGENCY TIMER PAUSED // ALL FLEET CLOCKS ON HOLD // FACILITATOR RESUME REQUIRED',
  })).toBeVisible();
});
it('lists the game and web app credits when the finale is live', () => {
  act(() => {
    const state = useSessionStore.getState();
    state.setSession({
      ...state.session!,
      fleetRedAlert: { active: true, revision: 4, text: 'Wolf attack imminent' },
      pressDispatch: {
        dispatches: [{ id: 'dispatch-1', text: 'Fleet status update' }],
        revision: 2,
      },
      debriefMode: { active: true, revision: 1 },
    });
  });

  render(<FleetBroadcast />);

  expect(screen.getByRole('status', {
    name: 'CREDITS // BASED ON THE ORIGINAL MEGAGAME DEN OF WOLVES BY JOHN MIZON (SOUTH WEST MEGAGAMES) // NEW EDEN GAME DESIGN: JOHN KEYWORTH (KIWI GAME DESIGN) // WEB APP LEAD: EMERALD FLEUR PHAM',
  })).toBeVisible();
});

it('drains finale credits into the waiting ticker and replays only on a new revision', () => {
  const firstId = 's1:finale-credits:1';
  const credits = 'CREDITS // BASED ON THE ORIGINAL MEGAGAME DEN OF WOLVES BY JOHN MIZON (SOUTH WEST MEGAGAMES) // NEW EDEN GAME DESIGN: JOHN KEYWORTH (KIWI GAME DESIGN) // WEB APP LEAD: EMERALD FLEUR PHAM';
  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    debriefMode: { active: true, revision: 1 },
  }));
  const view = render(<FleetBroadcast />);

  expect(screen.getByRole('status', { name: credits })).toBeVisible();
  const outgoing = [...view.container.querySelectorAll<HTMLElement>(
    `.fleet-ticker__group[data-message-id="${firstId}"]`,
  )];
  expect(outgoing).toHaveLength(2);

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    debriefMode: { active: false, revision: 2 },
  }));
  expect(screen.getByRole('status', { name: 'AIRSPACE CONTROL // AWAITING DISPATCH' })).toBeVisible();
  outgoing.forEach((group) => expect(group).toBeInTheDocument());
  outgoing.forEach((group) => fireEvent.animationEnd(group));
  expect(screen.queryByRole('status', { name: credits })).not.toBeInTheDocument();

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    debriefMode: { active: true, revision: 2 },
  }));
  expect(screen.getByRole('status', { name: credits })).toBeVisible();
  expect(view.container.querySelector(
    '.fleet-ticker__group[data-message-id="s1:finale-credits:2"]',
  )).toBeInTheDocument();
});

it('keeps the last press copy moving until it clears the ticker window', () => {
  const state = useSessionStore.getState();
  const press = tickerMessage({
    id: 's1:press-dispatch:1', sequence: 1, source: 'press', priority: 20,
    sourceId: 'dispatch-1', text: 'SNN // Convoy arrival confirmed',
  });
  state.setSession({
    ...state.session!,
    pressDispatch: {
      dispatches: [{ id: 'dispatch-1', text: 'SNN // Convoy arrival confirmed' }],
      revision: 1,
    },
    fleetTicker: tickerState(press, 1),
  });
  const view = render(<FleetBroadcast />);

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    pressDispatch: { dispatches: [], revision: 2 },
    fleetTicker: tickerState(null, 2),
  }));

  expect(screen.getByLabelText('Fleet broadcasts'))
    .toHaveTextContent('SNN // Convoy arrival confirmed');
  view.container.querySelectorAll<HTMLElement>(
    '.fleet-ticker__group[data-message-id="s1:press-dispatch:1"]',
  ).forEach((group) => fireEvent.animationEnd(group));
  expect(screen.getByRole('status', { name: 'AIRSPACE CONTROL // AWAITING DISPATCH' })).toBeVisible();
});

it('shows every active press dispatch on the fleet ticker', () => {
  act(() => {
    const state = useSessionStore.getState();
    const press = tickerMessage({
      id: 's1:fleet-ticker:1', sequence: 1, source: 'press', priority: 20,
      sourceId: 'dispatch-2', text: 'SNN // First report // SNN // Second report',
    });
    state.setSession({
      ...state.session!,
      pressDispatch: {
        dispatches: [
          { id: 'dispatch-1', text: 'SNN // First report' },
          { id: 'dispatch-2', text: 'SNN // Second report' },
        ],
        revision: 2,
      },
      fleetTicker: tickerState(press, 1),
    });
  });
  render(<FleetBroadcast />);
  expect(screen.getByRole('status', {
    name: 'SNN // First report // SNN // Second report',
  })).toBeVisible();
});
it('does not offer the command to other roles and shows fleet messages to them', () => {
  act(() => {
    const state = useSessionStore.getState();
    state.setMe({ ...state.me!, activeConsoleRoleId: 'wing-commander' });
    state.setSession({
      ...state.session!,
      fleetRedAlert: { active: false, revision: 2 },
      fleetTicker: tickerState(tickerMessage({
        id: 's1:fleet-ticker:2', sequence: 2, source: 'automatic', priority: 40,
        sourceId: 'red-alert:2', text: 'AEGIS // RED ALERT CANCELLED BY AEGIS, STAND DOWN, STAND DOWN ALL BATTLESTATIONS. REPEAT, STAND DOWN, STAND DOWN ALL BATTLESTATIONS. RED ALERT CANCELLED BY AEGIS.',
      }), 2),
    });
  });
  render(<MemoryRouter><AegisConsoleWorkspace roleId="wing-commander" galacticCoordinate="0000" fuel={0} /><FleetBroadcast /></MemoryRouter>);
  expect(screen.queryByRole('button', { name: 'Fleetwide red alert' })).not.toBeInTheDocument();
  expect(screen.getByRole('status', {
    name: 'AEGIS // RED ALERT CANCELLED BY AEGIS, STAND DOWN, STAND DOWN ALL BATTLESTATIONS. REPEAT, STAND DOWN, STAND DOWN ALL BATTLESTATIONS. RED ALERT CANCELLED BY AEGIS.',
  })).toBeVisible();
});
it('disables offline commands and reports server failures', async () => {
  transport.handle(() => { throw Object.assign(new Error('fleet alert revision 0 != 1 for uid u1'), { code: 'functions/unavailable' }); });
  renderWithCommands(<FleetAlertControl />);
  fireEvent.click(screen.getByRole('button', { name: 'OPEN RED ALERT COMMAND COVER' }));
  fireEvent.click(screen.getByRole('button', { name: 'RAISE FLEETWIDE RED ALERT' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('FLEET SERVICE IS TEMPORARILY UNAVAILABLE');
  expect(screen.queryByText(/revision 0/i)).not.toBeInTheDocument();
  act(() => useSessionStore.getState().setConnection('offline'));
  expect(screen.getByRole('button', { name: 'RAISE FLEETWIDE RED ALERT' })).toBeDisabled();
});

it('shows the ten-minute cooldown and unlocks without requiring a session update', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-06T12:00:00.000Z'));
  const state = useSessionStore.getState();
  state.setSession({ ...state.session!, fleetRedAlert: {
    active: false, revision: 2, raisedAt: '2026-09-06T11:55:00.000Z',
  } });
  render(<FleetAlertControl />);
  fireEvent.click(screen.getByRole('button', { name: 'OPEN RED ALERT COMMAND COVER' }));
  expect(screen.getByText('5 MINUTES REMAINING // FLEET ALERT COOLDOWN')).toBeVisible();
  expect(screen.getByRole('button', { name: 'RAISE FLEETWIDE RED ALERT' })).toBeDisabled();
  act(() => vi.advanceTimersByTime(5 * 60 * 1000));
  expect(screen.getByRole('button', { name: 'RAISE FLEETWIDE RED ALERT' })).toBeEnabled();
});

// 0.5.99 (617-A1 extension): the cooldown reads the same server-time floor as the attack deadline.
// The server still refuses an early alert; this only keeps a slow device from overstating the wait.
it('counts the fleet alert cooldown from the server-time floor when this device clock runs behind', () => {
  vi.useFakeTimers();
  // This device reads 12:00:00; the session's server-written time is already 12:04:00.
  vi.setSystemTime(new Date('2026-09-06T12:00:00.000Z'));
  const state = useSessionStore.getState();
  state.setSession({ ...state.session!, updatedAt: '2026-09-06T12:04:00.000Z', fleetRedAlert: {
    active: false, revision: 2, raisedAt: '2026-09-06T11:55:00.000Z',
  } });
  render(<FleetAlertControl />);
  fireEvent.click(screen.getByRole('button', { name: 'OPEN RED ALERT COMMAND COVER' }));
  expect(screen.getByText('1 MINUTE REMAINING // FLEET ALERT COOLDOWN')).toBeVisible();
  expect(screen.getByRole('button', { name: 'RAISE FLEETWIDE RED ALERT' })).toBeDisabled();
  act(() => vi.advanceTimersByTime(60 * 1000));
  expect(screen.getByRole('button', { name: 'RAISE FLEETWIDE RED ALERT' })).toBeEnabled();
});

it('prefixes and capitalizes custom Admiral alerts in the active warning sequence', () => {
  const state = useSessionStore.getState();
  state.setSession({ ...state.session!, fleetRedAlert: { active: true, revision: 1, text: 'hold position' }, pressDispatch: { dispatches: [{ id: 'dispatch-1', text: 'SNN // First report' }], revision: 1 } });
  render(<FleetBroadcast />);
  expect(screen.getByRole('status', { name: 'ICSN ADMIRAL // HOLD POSITION' })).toBeVisible();
  act(() => useSessionStore.getState().setSession({ ...useSessionStore.getState().session!, pressDispatch: { dispatches: [{ id: 'dispatch-1', text: 'SNN // First report' }, { id: 'dispatch-2', text: 'SNN // Updated report' }], revision: 2 } }));
  expect(screen.getByRole('status', { name: 'ICSN ADMIRAL // HOLD POSITION' })).toBeVisible();
});
it('converts the Admiral warning and default message to uppercase as it is written', async () => {
  renderWithCommands(<FleetAlertControl />);
  const input = screen.getByRole('textbox', { name: 'ALERT MESSAGE' });
  const original = (input as HTMLTextAreaElement).value;
  expect(original).toBe('RED ALERT // WOLF ATTACK IMMINENT ALL HANDS TO BATTLE STATIONS. NON-CREW MUST SHELTER IN PLACE UNTIL ALERT LIFTED');
  fireEvent.change(input, { target: { value: 'Hold position' } });
  expect(input).toHaveValue('HOLD POSITION');
  fireEvent.click(screen.getByRole('button', { name: 'RESTORE DEFAULT' }));
  expect(input).toHaveValue(original);
  fireEvent.change(input, { target: { value: 'Hold position' } });
  fireEvent.click(screen.getByRole('button', { name: 'OPEN RED ALERT COMMAND COVER' }));
  fireEvent.click(screen.getByRole('button', { name: 'RAISE FLEETWIDE RED ALERT' }));
  await expectAlertSent({ active: true, expectedRevision: 0, text: 'HOLD POSITION' });
});
