import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App, { stationRoleFromPath } from './App';
import {
  GM_ACCESS_TIMEOUT_MS,
  SESSION_STORAGE_KEY,
  useSessionStore,
} from '@/store/useSessionStore';
import type { ArbourVision, CommissarPurgeAuthority, FacilitatorRuleCall, GameSession, GmInstance, LoyaltyCensus, Player, RoleBrief, SetupReceipt, WolfAttackMemberView, WolfCultIntelligence } from '@/types/game';
import { SHIP_PLOT_RESIZE_MS } from '@/components/ShipPlot';
import { ambientDradisOccurrence, nextAmbientDradisChange } from '@/components/ambientDradisContact';
import { acknowledgeSessionWaiver, SESSION_WAIVER_STORAGE_KEY } from '@/lib/sessionWaiver';
import { MOTION_SAFETY_STORAGE_KEY } from '@/lib/motionSafety';
import { recommendedRoleIds } from '@/data/rolePresets';
import { normalizeCommandError } from '@/lib/commandErrors';
import { defaultCommandClient } from '@/lib/commandClient';

vi.mock('@/lib/sessionService', () => ({
  buildFighter: vi.fn(),
  exchangeFighterWings: vi.fn(),
  getWolfAmnestyView: vi.fn(async () => ({ type: 'wolf-amnesty-view',
    sessionId: useSessionStore.getState().session?.id ?? 's1', offer: null })),
  getWolfBoardingDefenceChoice: vi.fn(async () => null),
  getWolfBoardingSpecialChoice: vi.fn(async () => ({
    type: 'wolf-boarding-special-choice-unavailable', sessionId: 's1', reason: 'no-special-choice',
  })),
  getWolfRangeActionChoice: vi.fn(async () => null),
  getWolfForceFieldChoice: vi.fn(async () => null),
  commitWolfBoardingDefenceChoice: vi.fn(),
  commitWolfBoardingSpecialChoice: vi.fn(async () => ({
    status: 'committed', type: 'wolf-boarding-special-choice', sessionId: 's1', requestId: 'fixture-choice',
    turn: 1, revision: 1, currentStep: 'boarding', choiceKind: 'commander',
  })),
  commitWolfRangeActionChoice: vi.fn(),
  commitWolfForceFieldChoice: vi.fn(),
  getAegisEnrichedWarheadChoice: vi.fn(async () => ({
    type: 'aegis-enriched-warhead-view', sessionId: 's1', attackId: 'fixture-attack',
    turn: 1, revision: 0, choiceStatus: 'unavailable', eligible: false, oreCost: 5,
  })),
  commitAegisEnrichedWarheadChoice: vi.fn(async () => ({
    type: 'aegis-enriched-warhead-result', status: 'committed', sessionId: 's1',
    requestId: 'fixture-choice', turn: 1, revision: 1,
    view: { type: 'aegis-enriched-warhead-view', sessionId: 's1', attackId: 'fixture-attack',
      turn: 1, revision: 1, choiceStatus: 'passed', eligible: false, oreCost: 5 },
  })),
  CONNECT_RETRY_INTERVAL_MS: 2_000,
  connectAutomatically: vi.fn().mockResolvedValue(undefined),
  beginOpenAirspacePhase: vi.fn().mockResolvedValue(undefined),
  acknowledgeWolfHackingAlert: vi.fn(),
  createSession: vi.fn(),
  disconnectFromSession: vi.fn(),
  joinSession: vi.fn(),
  kickGmInstance: vi.fn(),
  loginGmAccess: vi.fn(),
  listGmInstances: vi.fn().mockResolvedValue([]),
  logoutGmAccess: vi.fn(),
  popShipConfetti: vi.fn(),
  reconcileGmAuthority: vi.fn().mockResolvedValue(undefined),
  refreshPresence: vi.fn().mockResolvedValue(undefined),
  refreshCommissarPurgeAuthority: vi.fn().mockResolvedValue(null),
  requireStationReselectionForCurrentSession: vi.fn(),
  releaseConsoleRole: vi.fn().mockResolvedValue(undefined),
  releaseGmInstance: vi.fn(),
  selectConsoleRole: vi.fn().mockResolvedValue(undefined),
  setGmControlsLocked: vi.fn(),
  triggerDradisContact: vi.fn(),
}));

vi.mock('@/lib/scoutRequestService', () => ({ requestScout: vi.fn() }));

vi.mock('@/lib/firestore', () => ({
  subscribeCrisisReport: vi.fn(() => vi.fn()),
  subscribeGmActionAuditDetails: vi.fn(() => vi.fn()),
  sessionSnapshotAuthorityFor: vi.fn(() => ({ hasServerSessionAuthority: false })),
  subscribeConnectedPlayers: vi.fn(() => vi.fn()),
  subscribeShuttleDeparture: vi.fn(() => vi.fn()),
  subscribeSessionState: vi.fn(() => vi.fn()),
  // The Shuttle console's owner-role roster (#624) opens a session players listener.
  subscribeSessionPlayers: vi.fn(() => vi.fn()),
  subscribeWolfAttackMemberView: vi.fn((_sessionId: string, onView: (view: WolfAttackMemberView | null) => void) => {
    onView(null);
    return vi.fn();
  }),
  subscribeLoyaltyCensus: vi.fn(() => vi.fn()),
  subscribeGmWolfHackingAlerts: vi.fn(() => vi.fn()),
  subscribeGmPdfNewsRelayAudits: vi.fn(() => vi.fn()),
  subscribePlayerHackingNotices: vi.fn(() => vi.fn()),
  subscribeGmInstances: vi.fn((
    _sessionId: string,
    onInstances: (instances: readonly GmInstance[]) => void,
  ) => {
    onInstances([]);
    return vi.fn();
  }),
  subscribeShipConfetti: vi.fn(() => vi.fn()),
  subscribeSessionEvents: vi.fn((_sessionId: string, onEvents: (events: never[]) => void) => {
    onEvents([]);
    return vi.fn();
  }),
  subscribeDamageDraws: vi.fn((_sessionId: string, onDraws: (draws: never[]) => void) => {
    onDraws([]);
    return vi.fn();
  }),
  subscribeVipCards: vi.fn(() => vi.fn()),
}));

vi.mock('@/lib/versionUpgrade', () => ({
  startVersionUpgradeMonitor: vi.fn(() => vi.fn()),
}));

const {
  connectAutomatically,
  createSession,
  disconnectFromSession,
  joinSession,
  loginGmAccess,
  logoutGmAccess,
  reconcileGmAuthority,
  refreshPresence,
  requireStationReselectionForCurrentSession,
  releaseConsoleRole,
  selectConsoleRole,
} =
  await import('@/lib/sessionService');
const {
  sessionSnapshotAuthorityFor,
  subscribeLoyaltyCensus,
  subscribeSessionState,
} = await import('@/lib/firestore');
const { startVersionUpgradeMonitor } = await import('@/lib/versionUpgrade');
const { requestScout } = await import('@/lib/scoutRequestService');
// Panels without a test provider send through the default command client; no command reaches a server here.
const sendCommand = vi.spyOn(defaultCommandClient, 'send').mockResolvedValue({ kind: 'dropped' });

// App opens these route chunks with React.lazy. In a fresh test worker the
// first import of each transforms a large module graph, and under full-suite
// load that alone outlasts a 1 s findBy. Load them once while the file is
// collected so each findBy waits only for the render it asserts. React.lazy
// still suspends on first render, so every loading state stays visible (#530).
await Promise.all([
  import('@/routes/GmConsole'), import('@/routes/RoleBrief'), import('@/routes/SessionMode'),
  import('@/routes/ShuttleConsole'), import('@/components/AwayMissionDiscardPanel'),
  import('@/components/FleetGroupWorkspace'), import('@/routes/PresidentOffice'),
  import('@/routes/ElectionWorkspace'), import('@/components/CrisisReportPanel'), import('@/routes/ShipConsole'),
]);

describe('App', () => {
  const session: GameSession = {
    id: 's1',
    name: 'Table one',
    joinCode: '4821',
    phase: 'lobby',
    ownerUid: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const player: Player = {
    uid: 'u1',
    sessionId: 's1',
    displayName: 'GM',
    role: 'gm',
    seatId: null,
    joinedAt: '2026-01-01T00:00:00.000Z',
  };

  beforeEach(() => {
    window.location.hash = '#/';
    useSessionStore.getState().reset();
    localStorage.clear();
    sessionStorage.clear();
    vi.mocked(requestScout).mockReset();
    sendCommand.mockClear();
    localStorage.setItem(MOTION_SAFETY_STORAGE_KEY, JSON.stringify({
      acknowledgedAt: Date.now(),
      choice: 'reduce',
    }));
    acknowledgeSessionWaiver(localStorage, Date.now());
    vi.mocked(startVersionUpgradeMonitor).mockClear();
    vi.mocked(subscribeSessionState).mockReset().mockReturnValue(vi.fn());
    vi.mocked(subscribeLoyaltyCensus).mockReset().mockReturnValue(vi.fn());
    vi.mocked(requireStationReselectionForCurrentSession).mockReset().mockImplementation(() => {
      const store = useSessionStore.getState();
      if (
        store.connection !== 'live' ||
        store.sessionSnapshotFreshness !== 'server' ||
        !store.session ||
        !store.me
      ) return false;
      store.setMe({ ...store.me, activeConsoleRoleId: null });
      store.setCommunicationError(normalizeCommandError({
        code: 'functions/permission-denied',
        details: { commandError: 'station-selection-required' },
      }));
      return true;
    });
    vi.mocked(disconnectFromSession).mockImplementation(async () => {
      useSessionStore.getState().disconnect();
      return 'applied';
    });
    vi.mocked(logoutGmAccess).mockResolvedValue('applied');
  });

  afterEach(() => {
    vi.mocked(connectAutomatically).mockClear();
    vi.useRealTimers();
  });

  it('renders the landing route at the default hash', () => {
    render(<App />);
    expect(
      screen.getByRole('heading', { name: /Den of Wolves: New Eden/i }),
    ).toBeInTheDocument();
  });

  it('opens a directly linked private brief after a visible loading state', async () => {
    const member: Player = {
      ...player, role: 'player', assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral',
    };
    const brief: RoleBrief = {
      assignmentUid: 'u1', roleId: 'admiral', roleName: 'Admiral', vesselName: 'AEGIS',
      text: 'Command the fleet.', commonRules: 'Follow the common rules.', setupRevision: 1,
    };
    window.location.hash = '#/brief';
    useSessionStore.getState().setIdentity(session, member);
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setRoleBrief(brief);

    render(<App />);

    expect(screen.getByText('Opening private briefing…')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Admiral' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to stations' })).toHaveAttribute('href', '#/console');
  });

  it('keeps an in-app return path visible while the Press route chunk opens', async () => {
    window.location.hash = '#/press';
    useSessionStore.getState().setIdentity(session, { ...player, role: 'player' });
    useSessionStore.getState().setMode('console');

    render(<App />);

    expect(screen.getByText('Opening Press…')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to stations' })).toHaveAttribute('href', '#/console');
    expect(await screen.findByRole('heading', { name: /SNN Press Shuttle/i })).toBeInTheDocument();
  });

  it('returns a player from a stale station route to station selection with reselect guidance', async () => {
    window.location.hash = '#/ships/aegis/roles/admiral';
    const activeSession: GameSession = {
      ...session, phase: 'active', activeRoleIds: ['admiral'], activeVesselIds: ['aegis'],
    };
    const member: Player = {
      ...player, role: 'player', assignedRoleId: 'admiral', seatId: 'admiral',
      activeConsoleRoleId: null,
    };
    useSessionStore.getState().setIdentity(activeSession, member);
    useSessionStore.getState().setMode('console');
    vi.mocked(selectConsoleRole).mockImplementationOnce(async () => {
      useSessionStore.getState().setCommunicationError(normalizeCommandError({
        code: 'functions/permission-denied',
        details: { commandError: 'station-selection-required' },
        message: 'private station detail',
      }));
      throw { code: 'functions/permission-denied' };
    });

    render(<App />);

    await waitFor(() => expect(selectConsoleRole).toHaveBeenCalledWith('admiral'));
    expect(await screen.findByRole('heading', { name: 'Stations and consoles' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your previous station is no longer available. Return to station select and reselect your role.',
    );
    expect(useSessionStore.getState().session?.id).toBe('s1');
    expect(useSessionStore.getState().me?.uid).toBe('u1');
  });

  it('returns a player whose live casting assignment was released from the former station route', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    window.location.hash = '#/ships/shepherd/roles/shepherd-scientist';
    const castingSession: GameSession = {
      ...session,
      phase: 'casting',
      activeRoleIds: ['shepherd-scientist'],
      activeVesselIds: ['shepherd'],
    };
    const assigned: Player = {
      ...player,
      role: 'player',
      assignedRoleId: 'shepherd-scientist',
      seatId: 'shepherd-scientist',
      activeConsoleRoleId: 'shepherd-scientist',
    };
    useSessionStore.getState().setIdentity(castingSession, assigned);
    useSessionStore.getState().setMode('console');
    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());

    act(() => {
      handlers?.onPlayer?.({
        ...assigned,
        assignedRoleId: null,
        seatId: null,
        activeConsoleRoleId: null,
      });
      handlers?.onPlayerFreshness?.(true);
    });
    expect(useSessionStore.getState().communicationError).toBeNull();

    act(() => handlers?.onSessionFreshness?.(true));

    expect(await screen.findByRole('heading', { name: 'Stations and consoles' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your previous station is no longer available. Return to station select and reselect your role.',
    );
    expect(useSessionStore.getState().session?.id).toBe('s1');
    expect(useSessionStore.getState().me?.uid).toBe('u1');
  });

  it('returns a released player when session freshness arrives before the player projection', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    window.location.hash = '#/ships/shepherd/roles/shepherd-scientist';
    const castingSession: GameSession = {
      ...session, phase: 'casting', activeRoleIds: ['shepherd-scientist'],
      activeVesselIds: ['shepherd'],
    };
    const assigned: Player = {
      ...player, role: 'player', assignedRoleId: 'shepherd-scientist',
      seatId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist',
    };
    useSessionStore.getState().setIdentity(castingSession, assigned);
    useSessionStore.getState().setMode('console');

    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => {
      handlers?.onSessionFreshness?.(true);
      handlers?.onPlayer?.({
        ...assigned, assignedRoleId: null, seatId: null, activeConsoleRoleId: null,
      });
      handlers?.onPlayerFreshness?.(true);
    });

    expect(await screen.findByRole('heading', { name: 'Stations and consoles' })).toBeInTheDocument();
    expect(useSessionStore.getState().communicationError?.kind).toBe('station-selection-required');
  });

  it('keeps an unassigned read-only visitor on an occupied station route', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    window.location.hash = '#/ships/aegis/roles/admiral';
    const activeSession: GameSession = {
      ...session, phase: 'active', activeRoleIds: ['admiral'], activeVesselIds: ['aegis'],
    };
    const visitor: Player = {
      ...player, role: 'player', assignedRoleId: null, seatId: null, activeConsoleRoleId: null,
    };
    useSessionStore.getState().setIdentity(activeSession, visitor);
    useSessionStore.getState().setMode('console');

    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    vi.mocked(requireStationReselectionForCurrentSession).mockClear();
    act(() => {
      handlers?.onSessionFreshness?.(true);
      handlers?.onPlayer?.(visitor);
      handlers?.onPlayerFreshness?.(true);
    });

    expect(requireStationReselectionForCurrentSession).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('#/ships/aegis/roles/admiral');
    expect(useSessionStore.getState().communicationError).toBeNull();
  });

  it('keeps a player holding another station on a foreign read-only route', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    window.location.hash = '#/ships/aegis/roles/admiral';
    const activeSession: GameSession = {
      ...session, phase: 'active', activeRoleIds: ['admiral', 'dione-engineer'],
      activeVesselIds: ['aegis', 'dione'],
    };
    const visitor: Player = {
      ...player, role: 'player', assignedRoleId: 'dione-engineer', seatId: 'dione-engineer',
      activeConsoleRoleId: 'dione-engineer',
    };
    useSessionStore.getState().setIdentity(activeSession, visitor);
    useSessionStore.getState().setMode('console');

    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    vi.mocked(requireStationReselectionForCurrentSession).mockClear();
    act(() => {
      handlers?.onSessionFreshness?.(true);
      handlers?.onPlayer?.(visitor);
      handlers?.onPlayerFreshness?.(true);
    });

    expect(requireStationReselectionForCurrentSession).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('#/ships/aegis/roles/admiral');
  });

  it('returns a released Joint Engineering player from the former union route', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    const roleId = 'joint-engineering-shepherd-icebreaker';
    window.location.hash = `#/union/roles/${roleId}`;
    const activeSession: GameSession = {
      ...session, phase: 'casting', activeRoleIds: [roleId],
      activeVesselIds: ['shepherd', 'icebreaker'],
    };
    const assigned: Player = {
      ...player, role: 'player', assignedRoleId: roleId, seatId: roleId,
      activeConsoleRoleId: roleId,
    };
    useSessionStore.getState().setIdentity(activeSession, assigned);
    useSessionStore.getState().setMode('console');

    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => {
      handlers?.onSessionFreshness?.(true);
      handlers?.onPlayer?.({
        ...assigned, assignedRoleId: null, seatId: null, activeConsoleRoleId: null,
      });
      handlers?.onPlayerFreshness?.(true);
    });

    expect(await screen.findByRole('heading', { name: 'Stations and consoles' })).toBeInTheDocument();
    expect(useSessionStore.getState().communicationError?.kind).toBe('station-selection-required');
  });

  const STARLIGHT_DRAFT_KEY = 'pc10:scout-draft:s1:u1:starlight';
  const starlightDraft = {
    version: 1, sessionId: 's1', uid: 'u1', entitlementId: 'starlight', targetCoordinate: '5143',
  };

  it.each([
    ['Starlight, player freshness first', 'starlight', 'wing-commander', false],
    ['Starlight, session freshness first', 'starlight', 'wing-commander', true],
    ['Ally, Union owner', 'ally', 'joint-engineering-shepherd-icebreaker', false],
  ] as const)('returns the released canonical shuttle owner to station selection: %s', async (
    _name, shuttleId, roleId, sessionFreshFirst,
  ) => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    window.location.hash = `#/shuttles/${shuttleId}`;
    const assigned: Player = {
      ...player, role: 'player', assignedRoleId: roleId, seatId: roleId,
      activeConsoleRoleId: roleId,
    };
    useSessionStore.getState().setIdentity({
      ...session, phase: 'casting', activeRoleIds: recommendedRoleIds(8),
      activeVesselIds: ['aegis', 'shepherd', 'icebreaker', 'quellon', 'refinery-124'],
    }, assigned);
    useSessionStore.getState().setMode('console');
    if (shuttleId === 'starlight') sessionStorage.setItem(STARLIGHT_DRAFT_KEY, JSON.stringify(starlightDraft));
    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    if (shuttleId === 'starlight') {
      expect(await screen.findByRole('textbox', { name: 'Printed system coordinate' })).toHaveValue('5143');
      expect(screen.getByRole('button', { name: 'Record request' })).toBeDisabled();
    } else {
      expect(await screen.findByRole('heading', { name: 'U.S. Ally' })).toBeInTheDocument();
    }

    if (sessionFreshFirst) act(() => handlers?.onSessionFreshness?.(true));
    act(() => handlers?.onPlayer?.({
      ...assigned, assignedRoleId: null, seatId: null, activeConsoleRoleId: null,
    }));
    if (!sessionFreshFirst) {
      act(() => handlers?.onPlayerFreshness?.(true));
      expect(useSessionStore.getState().communicationError).toBeNull();
      act(() => handlers?.onSessionFreshness?.(true));
    } else {
      act(() => handlers?.onPlayerFreshness?.(true));
    }

    expect(await screen.findByRole('heading', { name: 'Stations and consoles' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your previous station is no longer available. Return to station select and reselect your role.',
    );
    expect(window.location.hash).toBe('#/console');
    expect(useSessionStore.getState().me).toMatchObject({
      uid: 'u1', sessionId: 's1', assignedRoleId: null, seatId: null, activeConsoleRoleId: null,
    });
    if (shuttleId === 'starlight') {
      expect(JSON.parse(sessionStorage.getItem(STARLIGHT_DRAFT_KEY) ?? 'null')).toEqual(starlightDraft);
    }
  });

  it('restores the unsent Starlight coordinate when the reselected Wing Commander re-enters without submitting it', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    window.location.hash = '#/shuttles/starlight';
    const assigned: Player = {
      ...player, role: 'player', assignedRoleId: 'wing-commander', seatId: 'wing-commander',
      activeConsoleRoleId: 'wing-commander',
    };
    useSessionStore.getState().setIdentity({
      ...session, phase: 'casting', activeRoleIds: recommendedRoleIds(8),
      activeVesselIds: ['aegis', 'shepherd', 'icebreaker', 'quellon', 'refinery-124'],
    }, assigned);
    useSessionStore.getState().setMode('console');
    sessionStorage.setItem(STARLIGHT_DRAFT_KEY, JSON.stringify(starlightDraft));
    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    expect(await screen.findByRole('textbox', { name: 'Printed system coordinate' })).toHaveValue('5143');

    act(() => {
      handlers?.onPlayer?.({ ...assigned, assignedRoleId: null, seatId: null, activeConsoleRoleId: null });
      handlers?.onPlayerFreshness?.(true);
      handlers?.onSessionFreshness?.(true);
    });
    expect(await screen.findByRole('heading', { name: 'Stations and consoles' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('reselect your role');

    act(() => {
      handlers?.onPlayer?.(assigned);
      handlers?.onPlayerFreshness?.(true);
      useSessionStore.getState().setCommunicationError(null);
    });
    act(() => { window.location.hash = '#/shuttles/starlight'; });

    expect(await screen.findByRole('textbox', { name: 'Printed system coordinate' })).toHaveValue('5143');
    expect(screen.getByRole('button', { name: 'Record request' })).toBeDisabled();
    expect(requestScout).not.toHaveBeenCalled();
  });

  it('keeps the unsent Starlight coordinate through Back to the Wing console and ship consoles', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/shuttles/starlight';
    const assigned: Player = {
      ...player, role: 'player', assignedRoleId: 'wing-commander', seatId: 'wing-commander',
      activeConsoleRoleId: 'wing-commander',
    };
    useSessionStore.getState().setIdentity({
      ...session, phase: 'casting', activeRoleIds: recommendedRoleIds(8),
      activeVesselIds: ['aegis', 'shepherd', 'icebreaker', 'quellon', 'refinery-124'],
    }, assigned);
    useSessionStore.getState().setMode('console');
    render(<App />);

    await user.type(await screen.findByRole('textbox', { name: 'Printed system coordinate' }), '5143');
    await user.click(screen.getByRole('link', { name: 'Back to AEGIS Wing Commander console' }));
    expect(window.location.hash).toBe('#/ships/aegis/roles/wing-commander');
    await user.click(await screen.findByRole('link', { name: 'View ship consoles' }));
    expect(window.location.hash).toBe('#/ships/aegis/roles');

    act(() => { window.location.hash = '#/ships/aegis/roles/wing-commander'; });
    await user.click(await screen.findByRole('link', { name: 'Open Starlight shuttle console' }));
    expect(window.location.hash).toBe('#/shuttles/starlight');
    expect(await screen.findByRole('textbox', { name: 'Printed system coordinate' })).toHaveValue('5143');
    expect(screen.getByRole('button', { name: 'Record request' })).toBeDisabled();
    expect(requestScout).not.toHaveBeenCalled();
  });

  it('keeps the Starlight owner whose assignment is restored before fresh reconciliation', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    window.location.hash = '#/shuttles/starlight';
    const assigned: Player = {
      ...player, role: 'player', assignedRoleId: 'wing-commander', seatId: 'wing-commander',
      activeConsoleRoleId: 'wing-commander',
    };
    useSessionStore.getState().setIdentity({ ...session, phase: 'casting' }, assigned);
    useSessionStore.getState().setMode('console');
    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    vi.mocked(requireStationReselectionForCurrentSession).mockClear();
    act(() => {
      handlers?.onPlayer?.({ ...assigned, assignedRoleId: null, seatId: null, activeConsoleRoleId: null });
      handlers?.onPlayerFreshness?.(true);
      handlers?.onPlayer?.(assigned);
      handlers?.onPlayerFreshness?.(true);
      handlers?.onSessionFreshness?.(true);
    });
    expect(requireStationReselectionForCurrentSession).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('#/shuttles/starlight');
    expect(useSessionStore.getState().communicationError).toBeNull();
  });

  it.each(['visitor', 'other-role control holder', 'GM'] as const)(
    'keeps the Starlight %s outside canonical owner-release routing', async (audience) => {
      let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
      vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
        handlers = nextHandlers;
        return vi.fn();
      });
      window.location.hash = '#/shuttles/starlight';
      const member: Player = {
        ...player, role: audience === 'GM' ? 'gm' : 'player',
        assignedRoleId: audience === 'other-role control holder' ? 'shepherd-captain' : null,
        seatId: audience === 'other-role control holder' ? 'shepherd-captain' : null,
        activeConsoleRoleId: audience === 'other-role control holder' ? 'shepherd-captain' : null,
      };
      useSessionStore.getState().setIdentity({
        ...session, phase: 'casting',
        shuttleControl: { starlight: {
          shuttleId: 'starlight', ownerRoleId: 'wing-commander', ownerUid: 'u2',
          holderUid: audience === 'other-role control holder' ? 'u1' : 'u2', revision: 2,
        } },
      }, member);
      useSessionStore.getState().setMode('console');
      render(<App />);
      await waitFor(() => expect(handlers).toBeDefined());
      vi.mocked(requireStationReselectionForCurrentSession).mockClear();
      act(() => {
        handlers?.onSessionFreshness?.(true);
        handlers?.onPlayer?.({ ...member, assignedRoleId: null, seatId: null, activeConsoleRoleId: null });
        handlers?.onPlayerFreshness?.(true);
      });
      expect(requireStationReselectionForCurrentSession).not.toHaveBeenCalled();
      expect(useSessionStore.getState().communicationError).toBeNull();
      expect(window.location.hash).toBe('#/shuttles/starlight');
    },
  );

  it.each(['UID', 'session'] as const)('discards a pending Starlight release across a changed %s', async (changed) => {
    const subscriptions: Parameters<typeof subscribeSessionState>[2][] = [];
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      subscriptions.push(nextHandlers);
      return vi.fn();
    });
    window.location.hash = '#/shuttles/starlight';
    const assigned: Player = {
      ...player, role: 'player', assignedRoleId: 'wing-commander', seatId: 'wing-commander',
      activeConsoleRoleId: 'wing-commander',
    };
    useSessionStore.getState().setIdentity({ ...session, phase: 'casting' }, assigned);
    useSessionStore.getState().setMode('console');
    render(<App />);
    await waitFor(() => expect(subscriptions).toHaveLength(1));
    const former = subscriptions[0]!;
    act(() => {
      former.onPlayer?.({ ...assigned, assignedRoleId: null, seatId: null, activeConsoleRoleId: null });
      former.onPlayerFreshness?.(true);
    });
    const nextSession = { ...session, id: changed === 'session' ? 's2' : 's1', phase: 'casting' as const };
    const nextPlayer = { ...assigned, uid: changed === 'UID' ? 'u2' : 'u1', sessionId: nextSession.id };
    act(() => useSessionStore.getState().setIdentity(nextSession, nextPlayer));
    await waitFor(() => expect(subscriptions).toHaveLength(2));
    vi.mocked(requireStationReselectionForCurrentSession).mockClear();
    act(() => {
      former.onSessionFreshness?.(true);
      former.onPlayer?.({ ...assigned, assignedRoleId: null, seatId: null, activeConsoleRoleId: null });
      former.onPlayerFreshness?.(true);
    });
    expect(requireStationReselectionForCurrentSession).not.toHaveBeenCalled();
    expect(useSessionStore.getState()).toMatchObject({
      session: { id: nextSession.id }, me: { uid: nextPlayer.uid }, communicationError: null,
    });
    expect(window.location.hash).toBe('#/shuttles/starlight');
  });

  const COLONEL = 'refinery-124-pdf-colonel';
  const CHEPU_DRAFT_KEY = 'pc10:shuttle-cargo-draft:s1:u1:chepu';
  const chepuDraft = {
    version: 1, sessionId: 's1', uid: 'u1', scope: 'chepu',
    value: { hostShipId: 'refinery-124', resourceId: 'securityTeams', amount: 2 },
  };
  const colonel: Player = {
    ...player, displayName: 'Colonel', role: 'player', assignedRoleId: COLONEL, seatId: COLONEL,
    activeConsoleRoleId: COLONEL, fleetGroupId: 'fleet-1',
  };
  const colonelSession: GameSession = {
    ...session, phase: 'active', currentTurn: 1, activeRoleIds: [COLONEL], activeVesselIds: ['refinery-124'],
    shipResources: { 'refinery-124': {
      ore: 0, fuel: 3, food: 10, water: 8, materials: 0, securityTeams: 4,
    } },
    shuttleCargo: { chepu: { securityTeams: 1 } },
    shuttleDockings: [{ shuttleId: 'chepu', shipId: 'refinery-124', dockedAt: 'SESSION START' }],
    shuttleControl: { chepu: {
      shuttleId: 'chepu', ownerRoleId: COLONEL, ownerUid: 'u1', holderUid: 'u1', revision: 5,
    } },
  };

  function chepuCargo(): HTMLElement {
    return screen.getByRole('region', { name: 'Shuttle cargo transfer' });
  }

  it('returns a released Colonel from Chepu to station selection and restores the unsent cargo choice only after reselect', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    window.location.hash = '#/shuttles/chepu';
    useSessionStore.getState().setIdentity(colonelSession, colonel);
    useSessionStore.getState().setMode('console');
    sessionStorage.setItem(CHEPU_DRAFT_KEY, JSON.stringify(chepuDraft));
    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    expect(await screen.findByRole('heading', { name: 'P.D.S. Chepu' }, { timeout: 5_000 })).toBeInTheDocument();
    expect(within(chepuCargo()).getByLabelText('Resource')).toHaveValue('securityTeams');
    expect(within(chepuCargo()).getByLabelText('Amount')).toHaveValue(2);

    act(() => {
      handlers?.onPlayer?.({ ...colonel, assignedRoleId: null, seatId: null, activeConsoleRoleId: null });
      handlers?.onPlayerFreshness?.(true);
      handlers?.onSessionFreshness?.(true);
    });
    expect(await screen.findByRole('heading', { name: 'Stations and consoles' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your previous station is no longer available. Return to station select and reselect your role.',
    );
    expect(window.location.hash).toBe('#/console');
    expect(screen.queryByRole('region', { name: 'Shuttle cargo transfer' })).not.toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem(CHEPU_DRAFT_KEY) ?? 'null')).toEqual(chepuDraft);

    act(() => {
      handlers?.onPlayer?.(colonel);
      handlers?.onPlayerFreshness?.(true);
      useSessionStore.getState().setCommunicationError(null);
    });
    act(() => { window.location.hash = '#/shuttles/chepu'; });

    await waitFor(() => expect(within(chepuCargo()).getByLabelText('Resource')).toHaveValue('securityTeams'));
    expect(within(chepuCargo()).getByLabelText('Amount')).toHaveValue(2);
    expect(sendCommand).not.toHaveBeenCalledWith(expect.objectContaining({ callable: 'transferShuttleCargoCommand' }));
  });

  it('returns a released Colonel from the console to station selection and restores the unsent relay only after reselect', async () => {
    const user = userEvent.setup();
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    const relayDraftKey = 'pc10:pdf-news-relay-draft:s1:u1:fleet-1';
    const relayDraft = { version: 1, sessionId: 's1', uid: 'u1', scope: 'fleet-1', value: 'Outer marker clear.' };
    sessionStorage.setItem(relayDraftKey, JSON.stringify(relayDraft));
    window.location.hash = `#/ships/refinery-124/roles/${COLONEL}`;
    useSessionStore.getState().setIdentity(colonelSession, colonel);
    useSessionStore.getState().setMode('console');
    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => {
      useSessionStore.getState().setConnection('live');
      useSessionStore.getState().setSessionSnapshotFreshness('server');
    });
    const relayText = () => within(screen.getByRole('region', { name: 'P.D.F. Colonel news relay' }))
      .getByRole('textbox', { name: 'News for your current fleet group' });
    await user.click(await screen.findByRole('button', { name: 'Ship systems' }, { timeout: 5_000 }));
    expect(relayText()).toHaveValue('Outer marker clear.');

    act(() => {
      handlers?.onPlayer?.({ ...colonel, assignedRoleId: null, seatId: null, activeConsoleRoleId: null });
      handlers?.onPlayerFreshness?.(true);
      handlers?.onSessionFreshness?.(true);
    });
    expect(await screen.findByRole('heading', { name: 'Stations and consoles' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your previous station is no longer available. Return to station select and reselect your role.',
    );
    expect(window.location.hash).toBe('#/console');
    expect(screen.queryByRole('region', { name: 'P.D.F. Colonel news relay' })).not.toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem(relayDraftKey) ?? 'null')).toEqual(relayDraft);

    act(() => {
      handlers?.onPlayer?.(colonel);
      handlers?.onPlayerFreshness?.(true);
      useSessionStore.getState().setCommunicationError(null);
    });
    act(() => { window.location.hash = `#/ships/refinery-124/roles/${COLONEL}`; });
    await user.click(await screen.findByRole('button', { name: 'Ship systems' }, { timeout: 5_000 }));
    await waitFor(() => expect(relayText()).toHaveValue('Outer marker clear.'));
    await user.click(screen.getByRole('link', { name: 'View ship consoles' }));
    expect(window.location.hash).toBe('#/ships/refinery-124/roles');
  });

  it('keeps the unsent Chepu cargo choice through Back to the Colonel console and Refinery 124 consoles', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/shuttles/chepu';
    useSessionStore.getState().setIdentity(colonelSession, colonel);
    useSessionStore.getState().setMode('console');
    act(() => {
      useSessionStore.getState().setConnection('live');
      useSessionStore.getState().setSessionSnapshotFreshness('server');
    });
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'P.D.S. Chepu' }, { timeout: 5_000 })).toBeInTheDocument();
    await user.selectOptions(within(chepuCargo()).getByLabelText('Resource'), 'securityTeams');
    await user.clear(within(chepuCargo()).getByLabelText('Amount'));
    await user.type(within(chepuCargo()).getByLabelText('Amount'), '2');
    await user.click(screen.getByRole('link', { name: 'Back to Refinery 124 P.D.F. Colonel console' }));
    expect(window.location.hash).toBe(`#/ships/refinery-124/roles/${COLONEL}`);
    await user.click(await screen.findByRole('link', { name: 'View ship consoles' }));
    expect(window.location.hash).toBe('#/ships/refinery-124/roles');

    act(() => { window.location.hash = `#/ships/refinery-124/roles/${COLONEL}`; });
    await user.click(await screen.findByRole('link', { name: 'Open Chepu shuttle console' }));
    expect(window.location.hash).toBe('#/shuttles/chepu');
    await waitFor(() => expect(within(chepuCargo()).getByLabelText('Resource')).toHaveValue('securityTeams'));
    expect(within(chepuCargo()).getByLabelText('Amount')).toHaveValue(2);
    expect(sendCommand).not.toHaveBeenCalledWith(expect.objectContaining({ callable: 'transferShuttleCargoCommand' }));
  });

  it('drops a pending station release when the listener identity changes', async () => {
    const subscriptions: Parameters<typeof subscribeSessionState>[2][] = [];
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      subscriptions.push(nextHandlers);
      return vi.fn();
    });
    window.location.hash = '#/ships/shepherd/roles/shepherd-scientist';
    const assigned: Player = {
      ...player, role: 'player', assignedRoleId: 'shepherd-scientist',
      seatId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist',
    };
    useSessionStore.getState().setIdentity({ ...session, phase: 'casting' }, assigned);
    useSessionStore.getState().setMode('console');
    render(<App />);
    await waitFor(() => expect(subscriptions).toHaveLength(1));
    const former = subscriptions[0]!;
    act(() => {
      former.onPlayer?.({
        ...assigned, assignedRoleId: null, seatId: null, activeConsoleRoleId: null,
      });
      former.onPlayerFreshness?.(true);
    });
    expect(useSessionStore.getState().communicationError).toBeNull();

    const nextSession = { ...session, id: 's2', joinCode: '5932' };
    const nextPlayer = { ...assigned, uid: 'u2', sessionId: 's2' };
    act(() => useSessionStore.getState().setIdentity(nextSession, nextPlayer));
    await waitFor(() => expect(subscriptions).toHaveLength(2));
    act(() => former.onSessionFreshness?.(true));

    expect(useSessionStore.getState()).toMatchObject({
      session: { id: 's2' }, me: { uid: 'u2' }, communicationError: null,
    });
    expect(window.location.hash).toBe('#/ships/shepherd/roles/shepherd-scientist');
  });

  it('retains a fresh captain release across the authority-listener rebind', async () => {
    const subscriptions: Parameters<typeof subscribeSessionState>[2][] = [];
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      subscriptions.push(nextHandlers);
      return vi.fn();
    });
    window.location.hash = '#/ships/aegis/roles/admiral';
    const assigned: Player = {
      ...player, role: 'player', assignedRoleId: 'admiral', seatId: 'admiral',
      activeConsoleRoleId: 'admiral',
    };
    useSessionStore.getState().setIdentity({ ...session, phase: 'casting' }, assigned);
    useSessionStore.getState().setMode('console');
    render(<App />);
    await waitFor(() => expect(subscriptions).toHaveLength(1));

    act(() => {
      subscriptions[0]?.onPlayer?.({
        ...assigned, assignedRoleId: null, seatId: null, activeConsoleRoleId: null,
      });
      subscriptions[0]?.onPlayerFreshness?.(true);
    });
    await waitFor(() => expect(subscriptions).toHaveLength(2));
    expect(useSessionStore.getState().communicationError).toBeNull();
    act(() => subscriptions[1]?.onSessionFreshness?.(true));

    expect(await screen.findByRole('heading', { name: 'Stations and consoles' })).toBeInTheDocument();
    expect(useSessionStore.getState().communicationError?.kind).toBe('station-selection-required');
  });

  it.each([
    ['a cache-backed session callback', (handlers: Parameters<typeof subscribeSessionState>[2]) => {
      handlers.onSessionFreshness?.(false);
    }],
    ['a listener error', (handlers: Parameters<typeof subscribeSessionState>[2]) => {
      handlers.onError();
    }],
  ])('requires a renewed player snapshot after %s', async (_name, loseAuthority) => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    window.location.hash = '#/ships/shepherd/roles/shepherd-scientist';
    const assigned: Player = {
      ...player, role: 'player', assignedRoleId: 'shepherd-scientist',
      seatId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist',
    };
    useSessionStore.getState().setIdentity({ ...session, phase: 'casting' }, assigned);
    useSessionStore.getState().setMode('console');
    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    const released = {
      ...assigned, assignedRoleId: null, seatId: null, activeConsoleRoleId: null,
    };
    act(() => {
      handlers?.onPlayer?.(released);
      handlers?.onPlayerFreshness?.(true);
    });
    expect(useSessionStore.getState().communicationError).toBeNull();

    act(() => loseAuthority(handlers!));
    act(() => handlers?.onSessionFreshness?.(true));

    expect(useSessionStore.getState().communicationError).toBeNull();
    expect(window.location.hash).toBe('#/ships/shepherd/roles/shepherd-scientist');

    act(() => {
      handlers?.onPlayer?.(assigned);
      handlers?.onPlayerFreshness?.(true);
    });
    expect(useSessionStore.getState().communicationError).toBeNull();
  });

  it.each([
    ['escape', {
      escapeState: {
        status: 'pending' as const,
        shipId: 'shepherd',
        destructionEventId: 'destroyed-shepherd',
        revision: 1,
      },
    }],
    ['replacement', {
      replacementStatus: 'awaiting-re-role' as const,
      assignedRoleId: null,
      seatId: null,
      activeConsoleRoleId: null,
    }],
  ])('does not turn a live %s transition into a station-release error', async (_name, change) => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    window.location.hash = '#/ships/shepherd/roles/shepherd-scientist';
    const assigned: Player = {
      ...player, role: 'player', assignedRoleId: 'shepherd-scientist',
      seatId: 'shepherd-scientist', activeConsoleRoleId: 'shepherd-scientist',
    };
    useSessionStore.getState().setIdentity({ ...session, phase: 'active' }, assigned);
    useSessionStore.getState().setMode('console');
    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    vi.mocked(requireStationReselectionForCurrentSession).mockClear();
    act(() => {
      handlers?.onSessionFreshness?.(true);
      handlers?.onPlayer?.({ ...assigned, ...change });
      handlers?.onPlayerFreshness?.(true);
    });

    expect(requireStationReselectionForCurrentSession).not.toHaveBeenCalled();
    expect(useSessionStore.getState().communicationError).toBeNull();
  });

  it.each([
    ['GM', '/gm'],
    ['Press', '/press'],
    ['replacement', '/replacement/commissar'],
    ['escape', '/escape'],
    ['observer', '/ships/aegis/observer'],
    ['shuttle', '/shuttles/snn-press-shuttle'],
  ])('does not classify the %s workspace as a core station route', (_name, path) => {
    expect(stationRoleFromPath(path)).toBeUndefined();
  });

  it('requires a motion choice before exposing the game interface', async () => {
    localStorage.removeItem(MOTION_SAFETY_STORAGE_KEY);
    render(<App />);

    expect(screen.getByRole('dialog', { name: /motion safety check/i })).toBeVisible();
    expect(screen.getByRole('heading', {
      name: /Den of Wolves: New Eden/i,
      hidden: true,
    }).closest('[aria-hidden="true"]')).not.toBeNull();
    expect(connectAutomatically).not.toHaveBeenCalled();

    await userEvent.setup().click(screen.getByRole('button', { name: /normal motion/i }));

    expect(screen.queryByRole('dialog', { name: /motion safety check/i })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Den of Wolves: New Eden/i })).toBeVisible();
    await waitFor(() => expect(connectAutomatically).toHaveBeenCalledOnce());
  });

  it('automatically logs out GM access after the safety timeout', async () => {
    const authenticatedAt = Date.now() - GM_ACCESS_TIMEOUT_MS - 1;
    useSessionStore.getState().setGmAccessAuthenticatedAt(authenticatedAt);
    render(<App />);

    await act(async () => {
      await Promise.resolve();
    });

    expect(logoutGmAccess).toHaveBeenCalledOnce();
    expect(useSessionStore.getState().gmAccessAuthenticatedAt).toBeNull();
  });

  it('keeps a legacy private chart hidden when a different UID arrives before resume returns', async () => {
    const previousSession: GameSession = {
      ...session,
      playerDiscovery: {
        groupId: 'fleet-1', shipId: 'aegis', currentCoordinate: '8378',
        knownCoordinates: ['0000', '8378'], knownSystems: { 'system-17': '8378' },
        navigationLogs: [], pursuitDistance: 3, revision: 8,
      },
      shipGalacticCoordinates: { aegis: '8378' },
      shipNavigationLogs: { aegis: [] },
    };
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
      version: 1,
      state: {
        session: previousSession,
        me: { ...player, uid: 'previous-uid', role: 'player' },
        gmInstance: null,
        mode: 'console',
        lastRoute: '/console',
      },
    }));
    await useSessionStore.persist.rehydrate();
    // Model Firebase restoring a different account while the old session cache
    // is still present and before its automatic resume has returned.
    useSessionStore.getState().setMe({ ...player, uid: 'foreign-uid', role: 'player' });

    let resolveResume: (() => void) | undefined;
    vi.mocked(connectAutomatically).mockImplementation(() => new Promise((resolve) => {
      resolveResume = resolve;
    }));
    const { unmount } = render(<App />);

    await waitFor(() => expect(connectAutomatically).toHaveBeenCalledOnce());
    // The app has rendered the legacy cache before its Firebase resume reply;
    // a different UID cannot inherit the previous player's discovery.
    expect(useSessionStore.getState().me?.uid).toBe('foreign-uid');
    expect(useSessionStore.getState().session?.playerDiscovery).toBeUndefined();
    expect(useSessionStore.getState().session?.shipGalacticCoordinates).toBeUndefined();
    expect(useSessionStore.getState().session?.shipNavigationLogs).toBeUndefined();

    await act(async () => resolveResume?.());
    vi.mocked(connectAutomatically).mockResolvedValue(undefined);
    unmount();
  });

  it.each([
    '/roles',
    '/gm',
    '/console',
    '/press',
    '/ships/aegis/roles',
    '/ships/aegis/roles/admiral',
    '/ships/aegis/observer',
    '/union/roles/joint-engineering-quellon-refinery',
    '/shuttles/snn-press-shuttle',
  ])('returns a direct protected route without session identity to the landing page: %s', async (route) => {
    window.location.hash = '#' + route;

    render(<App />);

    expect(await screen.findByRole('heading', {
      name: /Den of Wolves: New Eden/i,
    })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/');
  });

  it('lets an escaping player return to Roles from the escape screen while every console route stays on the escape screen (#588)', async () => {
    window.location.hash = '#/ships/shepherd/roles/shepherd-scientist';
    const escaping: Player = {
      ...player, role: 'player', assignedRoleId: 'shepherd-scientist', seatId: 'shepherd-scientist',
      activeConsoleRoleId: 'shepherd-scientist',
      escapeState: { status: 'pending', shipId: 'shepherd', destructionEventId: 'destroyed-shepherd', revision: 1 },
    };
    useSessionStore.getState().setIdentity({
      ...session, phase: 'active', currentTurn: 3,
      activeRoleIds: ['admiral', 'shepherd-scientist'], activeVesselIds: ['aegis', 'shepherd'],
    }, escaping);
    useSessionStore.getState().setMode('console');
    const user = userEvent.setup();

    render(<App />);

    expect(await screen.findByRole('heading', { name: /escape state/i })).toBeInTheDocument();
    const back = screen.getByRole('link', { name: 'Back to role selection' });
    back.focus();
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('heading', { name: 'Stations and consoles' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/console');
    expect(screen.queryByRole('heading', { name: /escape state/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: /^Shepherd \/\/ Scientist/i }));
    expect(await screen.findByRole('heading', { name: /escape state/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Stations and consoles' })).not.toBeInTheDocument();
  });

  it('points an escaping player on Roles back to the step that leaves the destroyed ship', async () => {
    window.location.hash = '#/console';
    useSessionStore.getState().setIdentity({
      ...session, phase: 'active', currentTurn: 3,
      activeRoleIds: ['admiral', 'shepherd-scientist'], activeVesselIds: ['aegis', 'shepherd'],
    }, {
      ...player, role: 'player', assignedRoleId: 'shepherd-scientist', seatId: 'shepherd-scientist',
      activeConsoleRoleId: 'shepherd-scientist',
      escapeState: { status: 'pending', shipId: 'shepherd', destructionEventId: 'destroyed-shepherd', revision: 1 },
    });
    useSessionStore.getState().setMode('console');
    const user = userEvent.setup();

    render(<App />);

    const notice = await screen.findByRole('region', { name: 'Your ship' });
    expect(notice).toHaveTextContent('SHEPHERD destroyed');
    const open = within(notice).getByRole('link', { name: 'Open the escape screen' });
    open.focus();
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('heading', { name: /escape state/i })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/escape');
  });

  it('returns a non-GM direct GM route to the safe console roster', async () => {
    window.location.hash = '#/gm';
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setMode('console');

    render(<App />);

    expect(await screen.findByRole('heading', { name: /stations and consoles/i })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/console');
  });

  it('keeps a foreign console URL available as a read-only inspection route', async () => {
    window.location.hash = '#/ships/aegis/roles/admiral';
    useSessionStore.getState().setIdentity(session, {
      ...player,
      activeConsoleRoleId: 'dione-engineer',
    });
    useSessionStore.getState().setMode('console');

    render(<App />);

    expect(await screen.findByRole('heading', { name: 'AEGIS' })).toBeInTheDocument();
    expect(screen.getByText('Console access // Read only')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/ships/aegis/roles/admiral');
  });

  it('requires a joined player to acknowledge the code of conduct before continuing', async () => {
    vi.useFakeTimers();
    window.location.hash = '#/console';
    localStorage.removeItem(SESSION_WAIVER_STORAGE_KEY);
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setMode('console');

    render(<App />);

    expect(screen.getByRole('dialog', { name: /code of conduct/i })).toBeVisible();
    expect(screen.getByRole('heading', { name: /stations and consoles/i })).toBeInTheDocument();

    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]!);
    fireEvent.click(checkboxes[1]!);
    fireEvent.click(checkboxes[2]!);
    act(() => vi.advanceTimersByTime(10_000));
    fireEvent.click(screen.getByRole('button', {
      name: 'Acknowledge regulations and continue',
    }));

    expect(screen.queryByRole('dialog', { name: /code of conduct/i })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /stations and consoles/i })).toBeVisible();
    expect(localStorage.getItem(SESSION_WAIVER_STORAGE_KEY)).toEqual(expect.any(String));
  });

  it('keeps code of conduct reset out of the global settings dialog', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/roles';
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());

    render(<App />);

    await user.click(screen.getByRole('button', { name: /settings/i }));

    expect(screen.queryByRole('button', { name: /reset code of conduct checklist/i }))
      .not.toBeInTheDocument();
  });

  it('reaches for Firebase as soon as it mounts, so the light can leave red', async () => {
    render(<App />);
    await waitFor(() => {
      expect(connectAutomatically).toHaveBeenCalledOnce();
    });
  });

  it('starts watching for a deployed version upgrade and stops on unmount', () => {
    const stop = vi.fn();
    vi.mocked(startVersionUpgradeMonitor).mockReturnValueOnce(stop);

    const { unmount } = render(<App />);

    expect(startVersionUpgradeMonitor).toHaveBeenCalledOnce();
    unmount();
    expect(stop).toHaveBeenCalledOnce();
  });

  it('retries the Firebase connection every two seconds while offline', async () => {
    vi.useFakeTimers();
    useSessionStore.getState().setConnection('offline');
    render(<App />);

    await vi.advanceTimersByTimeAsync(2_000);

    expect(connectAutomatically).toHaveBeenCalledTimes(2);
  });

  it('retries Firebase as soon as a background tab becomes visible', async () => {
    render(<App />);
    await waitFor(() => expect(connectAutomatically).toHaveBeenCalledOnce());
    vi.mocked(connectAutomatically).mockClear();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });

    act(() => document.dispatchEvent(new Event('visibilitychange')));

    await waitFor(() => expect(connectAutomatically).toHaveBeenCalledOnce());
    Reflect.deleteProperty(document, 'visibilityState');
  });

  it('reconciles a claimed GM instance with the server every five seconds', async () => {
    vi.useFakeTimers();
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setGmInstance({
      id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
      deviceLabel: 'Test browser', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    useSessionStore.getState().setConnection('live');
    render(<App />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });

    expect(reconcileGmAuthority).toHaveBeenCalled();
  });

  // PC10.3 L1.4 (#242) review repair. A resume stays outstanding while connect
  // attempts fail (or are rate-limited) even though the live listeners keep the
  // light green. Presence must keep renewing, or the server expires the device
  // and releases its seat, and the outstanding resume is retried at most every 6 s.
  async function runListenerLiveMinute() {
    for (let second = 0; second < 60; second += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      act(() => {
        useSessionStore.getState().setConnection('live');
        useSessionStore.getState().setSessionSnapshotFreshness('server');
      });
    }
  }

  it('keeps renewing presence and paces resume retries while the listeners are live but resume keeps failing', async () => {
    vi.useFakeTimers();
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setConnection('live');
    vi.mocked(refreshPresence).mockClear();
    vi.mocked(connectAutomatically).mockClear().mockImplementation(async () => {
      await Promise.resolve();
      useSessionStore.getState().setConnection('offline');
    });
    try {
      render(<App />);
      await runListenerLiveMinute();
      // One attempt on mount, then at most one per 6 s outstanding-resume interval.
      expect(vi.mocked(connectAutomatically).mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(vi.mocked(connectAutomatically).mock.calls.length).toBeLessThanOrEqual(11);
      // A 10 s heartbeat every interval: well inside the 45 s presence lease.
      expect(vi.mocked(refreshPresence).mock.calls.length).toBeGreaterThanOrEqual(5);
    } finally {
      vi.mocked(connectAutomatically).mockReset().mockResolvedValue(undefined);
    }
  });

  it('stops retrying resume once an attempt ends live and keeps renewing presence', async () => {
    vi.useFakeTimers();
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setConnection('live');
    vi.mocked(refreshPresence).mockClear();
    let attempts = 0;
    vi.mocked(connectAutomatically).mockClear().mockImplementation(async () => {
      attempts += 1;
      await Promise.resolve();
      // The first attempt fails; the retry's resume is accepted and ends live.
      useSessionStore.getState().setConnection(attempts === 1 ? 'offline' : 'live');
    });
    try {
      render(<App />);
      await runListenerLiveMinute();
      expect(connectAutomatically).toHaveBeenCalledTimes(2);
      expect(vi.mocked(refreshPresence).mock.calls.length).toBeGreaterThanOrEqual(5);
    } finally {
      vi.mocked(connectAutomatically).mockReset().mockResolvedValue(undefined);
    }
  });

  // #666 S3: a resume the client stopped waiting for is still outstanding even when the listener keeps
  // the view live, because only an accepted resume reclaims the seat and releases the outbox. The paced
  // retry continues until a resume is accepted.
  it('keeps the paced resume retry going after an unresolved resume while the listener keeps the view live', async () => {
    vi.useFakeTimers();
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setConnection('live');
    let attempts = 0;
    vi.mocked(connectAutomatically).mockClear().mockImplementation(async (options) => {
      attempts += 1;
      await Promise.resolve();
      const callbacks = options as { onResumeAccepted?: () => void; onResumeUnresolved?: () => void } | undefined;
      // The first two attempts go unanswered; the third is accepted.
      if (attempts <= 2) callbacks?.onResumeUnresolved?.();
      else callbacks?.onResumeAccepted?.();
    });
    try {
      render(<App />);
      await runListenerLiveMinute();
      expect(connectAutomatically).toHaveBeenCalledTimes(3);
    } finally {
      vi.mocked(connectAutomatically).mockReset().mockResolvedValue(undefined);
    }
  });

  // #666 bounded-resume review S1: each unresolved resume may still be queued on the server, so the paced
  // retry backs off (16, 32, then 64 s) instead of adding another every 16 s, and an accepted resume resets it.
  it('backs the paced resume retry off while resumes stay unresolved, and resets the pace on an accepted resume', async () => {
    vi.useFakeTimers();
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setSessionSnapshotFreshness('server');
    useSessionStore.getState().setConnection('live');
    const starts: number[] = [];
    vi.mocked(connectAutomatically).mockClear().mockImplementation(async (options) => {
      starts.push(Date.now());
      await Promise.resolve();
      const callbacks = options as { onResumeAccepted?: () => void;
        onResumeUnresolved?: (reason: 'failed' | 'unanswered') => void } | undefined;
      // Four unanswered attempts, then an accepted one, then unanswered again.
      if (starts.length === 5) callbacks?.onResumeAccepted?.();
      else callbacks?.onResumeUnresolved?.('unanswered');
    });
    try {
      render(<App />);
      for (let minute = 0; minute < 3; minute += 1) await runListenerLiveMinute();
      const gaps = starts.slice(1, 5).map((at, index) => at - starts[index]!);
      expect(gaps).toHaveLength(4);
      // The retry timer ticks every 2 s, so each start lands within one tick of its pace.
      [16_000, 32_000, 64_000, 64_000].forEach((pace, index) => {
        expect(gaps[index]).toBeGreaterThanOrEqual(pace);
        expect(gaps[index]).toBeLessThan(pace + 2_000);
      });
      // Accepted: no further retry while the view stays live.
      expect(starts).toHaveLength(5);

      // The view drops: the next retry comes at the ordinary pace, and the next unresolved one at 16 s.
      act(() => { useSessionStore.getState().setConnection('offline'); });
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      expect(starts.length).toBeGreaterThanOrEqual(7);
      expect(starts[5]! - starts[4]!).toBeLessThan(16_000);
      expect(starts[6]! - starts[5]!).toBeGreaterThanOrEqual(16_000);
      expect(starts[6]! - starts[5]!).toBeLessThan(18_000);
    } finally {
      random.mockRestore();
      vi.mocked(connectAutomatically).mockReset().mockResolvedValue(undefined);
    }
  });

  it('renews live presence every ten seconds', async () => {
    vi.useFakeTimers();
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setConnection('live');
    render(<App />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(refreshPresence).toHaveBeenCalled();
  });

  it.each(['connect', 'heartbeat', 'reconcile'] as const)(
    'keeps slow %s checks to one pending request and resumes after settlement', async (kind) => {
      vi.useFakeTimers();
      const check = kind === 'connect' ? connectAutomatically
        : kind === 'heartbeat' ? refreshPresence : reconcileGmAuthority;
      vi.mocked(check).mockClear();
      let finish: () => void = () => undefined;
      vi.mocked(check).mockImplementationOnce(() => new Promise<void>((resolve) => {
        finish = resolve;
      }));
      if (kind !== 'connect') {
        useSessionStore.getState().setIdentity(session, player);
        useSessionStore.getState().setGmInstance({
          id: 'instance-1', sessionId: 's1', uid: 'u1', name: 'Bridge',
          deviceLabel: 'Phone', claimedAt: session.createdAt,
        });
        useSessionStore.getState().setConnection('live');
      }
      const { unmount } = render(<App />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
        if (kind === 'connect') window.dispatchEvent(new Event('online'));
      });
      expect(check).toHaveBeenCalledTimes(1);
      await act(async () => {
        finish();
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(vi.mocked(check).mock.calls.length).toBeGreaterThan(1);
      unmount();
      const calls = vi.mocked(check).mock.calls.length;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(check).toHaveBeenCalledTimes(calls);
    },
  );

  it('shows the active session code in the top-level header', () => {
    useSessionStore.getState().setSession(session);

    render(<App />);

    expect(screen.getByLabelText('Session code 4821')).toBeInTheDocument();
    expect(screen.getByText('4821')).toBeInTheDocument();
  });

  it('mounts the shared finale layer above every routed viewport', async () => {
    window.location.hash = '#/console';
    useSessionStore.getState().setIdentity({
      ...session,
      debriefMode: { active: true, revision: 1 },
    }, player);
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/console');

    const { container } = render(<App />);

    expect(await screen.findByRole('heading', { name: /stations and consoles/i })).toBeInTheDocument();
    expect(container.querySelector('.debrief-mode')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelectorAll('.debrief-mode__confetti-piece')).toHaveLength(72);
  });

  it('restores the last in-session page when a tab reopens at the root', async () => {
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setMe(player);
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/console');

    render(<App />);

    expect(
      await screen.findByRole('heading', { name: /stations and consoles/i }),
    ).toBeInTheDocument();
    expect(window.location.hash).toBe('#/console');
    expect(createSession).not.toHaveBeenCalled();
    expect(vi.mocked(joinSession)).not.toHaveBeenCalled();
  });

  it('subscribes to authoritative session state while a player is connected', async () => {
    const authority = { hasServerSessionAuthority: true };
    vi.mocked(sessionSnapshotAuthorityFor).mockReturnValue(authority);
    useSessionStore.getState().setIdentity(session, player);

    render(<App />);

    await waitFor(() => {
      expect(sessionSnapshotAuthorityFor).toHaveBeenCalledWith('s1', 'u1');
      expect(subscribeSessionState).toHaveBeenCalledWith(
        's1', 'u1', expect.objectContaining({ sessionSnapshotAuthority: authority }),
      );
    });
  });

  it('rebinds private projections after a same-player reconnect restores the session', async () => {
    const subscriptions: Array<Parameters<typeof subscribeSessionState>[2]> = [];
    vi.mocked(subscribeSessionState).mockImplementation((_id, _uid, handlers) => {
      subscriptions.push(handlers);
      return vi.fn();
    });
    const activeSession: GameSession = { ...session, phase: 'active' };
    const member: Player = {
      ...player, role: 'player', assignedRoleId: 'admiral', activeConsoleRoleId: 'admiral',
    };
    const brief: RoleBrief = {
      assignmentUid: 'u1', roleId: 'admiral', roleName: 'Admiral', vesselName: 'AEGIS',
      text: 'Command the fleet.', commonRules: 'Follow the common rules.', setupRevision: 1,
    };
    window.location.hash = '#/ships/aegis/roles/admiral';
    useSessionStore.getState().setIdentity(activeSession, member);
    useSessionStore.getState().setMode('console');
    const { unmount } = render(<App />);
    await waitFor(() => expect(subscriptions).toHaveLength(1));
    act(() => subscriptions[0]?.onRoleBrief?.(brief));
    expect(useSessionStore.getState().roleBrief).toEqual(brief);

    // The callable resume refreshes public identity. Its private Firestore
    // listeners must be rebound even when UID, role, and route are unchanged.
    act(() => useSessionStore.getState().setIdentity(activeSession, member));
    expect(useSessionStore.getState().roleBrief).toBeNull();
    await waitFor(() => expect(subscriptions).toHaveLength(2));
    act(() => subscriptions[0]?.onRoleBrief?.(brief));
    expect(useSessionStore.getState().roleBrief).toBeNull();
    act(() => subscriptions[1]?.onRoleBrief?.(brief));
    expect(useSessionStore.getState().roleBrief).toEqual(brief);
    expect(window.location.hash).toBe('#/ships/aegis/roles/admiral');
    unmount();
  });

  it('keeps ordinary members online without opening the GM-only census listener', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    const member = { ...player, role: 'player' as const };
    useSessionStore.getState().setIdentity(session, member);

    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => {
      handlers?.onPlayer(member);
      handlers?.onPlayerFreshness?.(true);
      handlers?.onSessionFreshness?.(true);
    });

    expect(subscribeLoyaltyCensus).not.toHaveBeenCalled();
    expect(useSessionStore.getState().connection).toBe('live');
  });

  it('rebinds the private facilitator-call listener across same-UID authority changes', async () => {
    const handlers: Array<Parameters<typeof subscribeSessionState>[2]> = [];
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers.push(nextHandlers);
      return vi.fn();
    });
    const member = { ...player, role: 'player' as const };
    const call: FacilitatorRuleCall = {
      sessionId: 's1', callId: 'call-1', revision: 1,
      ambiguity: 'Question', source: 'Reference', decision: 'Decision',
      audience: 'selected-player', recipientUid: 'u1', actorUid: 'gm1',
      createdAt: '2026-01-01T00:00:00.000Z', label: 'FACILITATOR RULE CALL',
    };
    useSessionStore.getState().setIdentity(session, member);
    const { unmount } = render(<App />);
    await waitFor(() => expect(handlers).toHaveLength(1));

    act(() => handlers[0]?.onFacilitatorRuleCall?.(call));
    expect(useSessionStore.getState().facilitatorRuleCall).toEqual(call);

    act(() => handlers[0]?.onPlayer?.({ ...member, role: 'gm' }));
    expect(useSessionStore.getState().facilitatorRuleCall).toBeNull();
    act(() => handlers[0]?.onFacilitatorRuleCall?.(call));
    expect(useSessionStore.getState().facilitatorRuleCall).toBeNull();
    await waitFor(() => expect(handlers).toHaveLength(2));

    act(() => handlers[1]?.onPlayer?.(member));
    await waitFor(() => expect(handlers).toHaveLength(3));
    act(() => handlers[1]?.onFacilitatorRuleCall?.(call));
    expect(useSessionStore.getState().facilitatorRuleCall).toBeNull();
    act(() => handlers[2]?.onFacilitatorRuleCall?.(call));
    expect(useSessionStore.getState().facilitatorRuleCall).toEqual(call);
    unmount();
  });

  it.each([true, false])('retains own discovery regardless of GM denial listener order (%s)', async (ownFirst) => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_id, _uid, next) => {
      handlers = next;
      return vi.fn();
    });
    useSessionStore.getState().setIdentity(session, { ...player, role: 'player', assignedRoleId: 'admiral' });
    const { unmount } = render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    const own = {
      groupId: 'fleet-1', shipId: 'aegis', currentCoordinate: '5143',
      knownCoordinates: ['0000', '5143'], knownSystems: { 'system-01': '0000', 'system-02': '5143' },
      pursuitDistance: 1, revision: 2,
      navigationLogs: [{ id: 'own-jump', type: 'self-jump' as const, shipId: 'aegis', origin: '0000',
        destination: '5143', occurredAt: '2026-09-12T12:00:00.000Z', stardate: '2026.255.120000' }],
    };
    act(() => {
      if (ownFirst) handlers?.onPlayerDiscovery?.(own);
      handlers?.onGmDiscovery?.(null);
      if (!ownFirst) handlers?.onPlayerDiscovery?.(own);
    });
    expect(useSessionStore.getState().session?.shipGalacticCoordinates).toEqual({ aegis: '5143' });
    expect(useSessionStore.getState().session?.shipNavigationLogs).toEqual({ aegis: own.navigationLogs });
    expect(useSessionStore.getState().session?.organiserSystems).toBeUndefined();
    act(() => handlers?.onSession({ ...session, currentTurn: 3 }));
    expect(useSessionStore.getState().session?.currentTurn).toBe(3);
    expect(useSessionStore.getState().session?.shipGalacticCoordinates).toEqual({ aegis: '5143' });
    expect(useSessionStore.getState().session?.shipNavigationLogs).toEqual({ aegis: own.navigationLogs });
    unmount();
  });

  it('waits for fresh session and player authority and clears candidate reveals on reconnect changes', async () => {
    const subscriptions: Parameters<typeof subscribeSessionState>[2][] = [];
    vi.mocked(subscribeSessionState).mockImplementation((_id, _uid, next) => {
      subscriptions.push(next);
      return vi.fn();
    });
    const member: Player = {
      ...player, role: 'player', assignedRoleId: 'admiral', fleetGroupId: 'fleet-1',
    };
    useSessionStore.getState().setIdentity({ ...session, phase: 'active' }, member);
    const { unmount } = render(<App />);
    await waitFor(() => expect(subscriptions).toHaveLength(1));
    const first = subscriptions[0]!;
    const projection = {
      groupId: 'fleet-1', fleetGroupVesselIds: ['aegis'], shipId: 'aegis', currentCoordinate: '0000',
      knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' }, pursuitDistance: 0,
      navigationLogs: [], revision: 3,
      candidateReveals: [{ code: 'N' as const, title: 'Ancient Jump Ring' }],
    };
    act(() => first.onPlayerDiscovery?.(projection));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toBeUndefined();
    act(() => first.onSessionFreshness?.(true));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toBeUndefined();
    act(() => first.onPlayerFreshness?.(true));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toEqual({
      groupId: 'fleet-1', candidateReveals: projection.candidateReveals, revision: 3,
    });

    // A new player projection invalidates the old group's reveal before the
    // reconnect membership and the private projection have both refreshed.
    act(() => first.onPlayer?.({ ...member }));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toBeUndefined();
    act(() => first.onPlayerDiscovery?.(projection));
    act(() => first.onPlayerFreshness?.(false));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toBeUndefined();

    act(() => first.onPlayer?.({ ...member, fleetGroupId: 'fleet-2' }));
    act(() => first.onPlayerDiscovery?.(projection));
    act(() => first.onPlayerFreshness?.(true));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toBeUndefined();
    unmount();
  });

  it('withdraws the previous group operational data immediately when current membership changes', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_id, _uid, next) => { handlers = next; return vi.fn(); });
    const member: Player = { ...player, role: 'player', assignedRoleId: 'admiral', fleetGroupId: 'fleet-1' };
    useSessionStore.getState().setIdentity({ ...session, phase: 'active', currentTurn: 2,
      memberSessionScope: { groupId: 'fleet-1', vesselIds: ['aegis'], craftIds: ['starlight'] },
      shipResources: { aegis: { ore: 0, fuel: 9, food: 4, water: 3, materials: 2, securityTeams: 4 } },
      shuttleDockings: [{ shuttleId: 'starlight', shipId: 'aegis', dockedAt: 'now' }],
      shuttleCargo: { starlight: { ore: 0, fuel: 2, food: 0, water: 0, materials: 0, securityTeams: 0 } },
    }, member);
    const { unmount } = render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => handlers?.onPlayer({ ...member, fleetGroupId: 'fleet-2' }));
    const current = useSessionStore.getState().session!;
    expect(current.currentTurn).toBe(2);
    expect(current.shipResources).toEqual({});
    expect(current.shuttleDockings).toEqual([]);
    expect(current.shuttleCargo).toEqual({});
    expect(current.memberSessionScope).toEqual({ groupId: 'fleet-2', vesselIds: [], craftIds: [] });
    unmount();
  });

  it('retains the protected GM navigation revision with its maps across a shared header update', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_id, _uid, next) => { handlers = next; return vi.fn(); });
    useSessionStore.getState().setIdentity(session, player);
    const { unmount } = render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => useSessionStore.getState().setSession({ ...session, gmNavigationRevision: 7,
      shipGalacticCoordinates: { aegis: '3145' } }));
    act(() => handlers?.onSession({ ...session, updatedAt: '2026-01-01T00:00:01.000Z' }));
    expect(useSessionStore.getState().session?.shipGalacticCoordinates).toEqual({ aegis: '3145' });
    expect(useSessionStore.getState().session?.gmNavigationRevision).toBe(7);
    unmount();
  });

  it('retains candidate reveals across fresh headers and same-player presence snapshots', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_id, _uid, next) => {
      handlers = next;
      return vi.fn();
    });
    const member: Player = {
      ...player, role: 'player', assignedRoleId: 'admiral', fleetGroupId: 'fleet-1',
    };
    useSessionStore.getState().setIdentity({ ...session, phase: 'active' }, member);
    const { unmount } = render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    const current = handlers!;
    const projection = {
      groupId: 'fleet-1', fleetGroupVesselIds: ['aegis'], shipId: 'aegis', currentCoordinate: '0000',
      knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' }, pursuitDistance: 0,
      navigationLogs: [], revision: 7,
      candidateReveals: [{ code: 'O' as const, title: 'Deep Nebula' }],
    };

    act(() => {
      current.onSessionFreshness?.(true);
      current.onPlayerFreshness?.(true);
      current.onPlayerDiscovery?.(projection);
    });
    const accepted = {
      groupId: 'fleet-1', candidateReveals: projection.candidateReveals, revision: 7,
    };
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toEqual(accepted);

    // Players are denied access to the organizer chart. That expected denial
    // must not revoke their separate, entitled group discovery projection.
    act(() => current.onGmDiscovery?.(null));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toEqual(accepted);

    act(() => current.onSession({ ...session, phase: 'active', currentTurn: 2 }));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toEqual(accepted);

    // Presence updates arrive as player snapshots; hide during revalidation,
    // then restore only after the unchanged player authority is server-fresh.
    act(() => current.onPlayer({ ...member }));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toBeUndefined();
    act(() => current.onPlayerFreshness?.(true));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toEqual(accepted);

    act(() => current.onPlayer({ ...member, fleetGroupId: 'fleet-2' }));
    act(() => current.onPlayerFreshness?.(true));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toBeUndefined();
    unmount();
  });

  it('clears candidate reveals and freshness after a listener error until a new projection arrives', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_id, _uid, next) => {
      handlers = next;
      return vi.fn();
    });
    const member: Player = {
      ...player, role: 'player', assignedRoleId: 'admiral', fleetGroupId: 'fleet-1',
    };
    useSessionStore.getState().setIdentity({ ...session, phase: 'active' }, member);
    const { unmount } = render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    const current = handlers!;
    const projection = {
      groupId: 'fleet-1', fleetGroupVesselIds: ['aegis'], shipId: 'aegis', currentCoordinate: '0000',
      knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' }, pursuitDistance: 0,
      navigationLogs: [], revision: 8,
      candidateReveals: [{ code: 'N' as const, title: 'Ancient Jump Ring' }],
    };
    act(() => {
      current.onSessionFreshness?.(true);
      current.onPlayerFreshness?.(true);
      current.onPlayerDiscovery?.(projection);
    });
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toEqual({
      groupId: 'fleet-1', candidateReveals: projection.candidateReveals, revision: 8,
    });

    act(() => current.onError());
    expect(useSessionStore.getState().sessionSnapshotFreshness).toBe('cache');
    expect(useSessionStore.getState().connection).toBe('offline');
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toBeUndefined();

    act(() => {
      current.onSessionFreshness?.(true);
      current.onPlayerFreshness?.(true);
    });
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toBeUndefined();
    act(() => current.onPlayerDiscovery?.(projection));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toEqual({
      groupId: 'fleet-1', candidateReveals: projection.candidateReveals, revision: 8,
    });

    act(() => window.dispatchEvent(new Event('offline')));
    expect(useSessionStore.getState().sessionSnapshotFreshness).toBe('cache');
    expect(useSessionStore.getState().connection).toBe('offline');
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toBeUndefined();
    act(() => {
      current.onSessionFreshness?.(true);
      current.onPlayerFreshness?.(true);
    });
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toBeUndefined();
    act(() => current.onPlayerDiscovery?.(projection));
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toEqual({
      groupId: 'fleet-1', candidateReveals: projection.candidateReveals, revision: 8,
    });
    act(() => useSessionStore.getState().setConnection('offline'));
    expect(useSessionStore.getState().sessionSnapshotFreshness).toBe('cache');
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toBeUndefined();
    act(() => {
      current.onSessionFreshness?.(true);
      current.onPlayerFreshness?.(true);
    });
    expect(useSessionStore.getState().session?.currentGroupCandidateReveals).toBeUndefined();
    unmount();
  });

  it('reopens the organiser map listener after a same-UID GM promotion and rejects the former listener', async () => {
    const subscriptions: Parameters<typeof subscribeSessionState>[2][] = [];
    const stop = vi.fn();
    vi.mocked(subscribeSessionState).mockImplementation((_id, _uid, next) => {
      subscriptions.push(next);
      return stop;
    });
    useSessionStore.getState().setIdentity(session, { ...player, role: 'player' });
    const { unmount } = render(<App />);
    await waitFor(() => expect(subscriptions).toHaveLength(1));
    const former = subscriptions[0]!;
    // The GM-only read was denied while this same browser was a player.
    act(() => former.onGmDiscovery?.(null));
    act(() => former.onPlayer(player));
    await waitFor(() => expect(subscriptions).toHaveLength(2));
    expect(stop).toHaveBeenCalled();
    const gm = {
      organiserSystems: { 'system-01': '0000', 'system-17': '8378' },
      organiserSites: {}, shipGalacticCoordinates: { aegis: '0000' },
      shipNavigationLogs: { aegis: [] }, pursuitDistances: { aegis: 0 },
    };
    act(() => subscriptions[1]?.onGmDiscovery?.(gm));
    expect(useSessionStore.getState().session?.organiserSystems).toEqual(gm.organiserSystems);
    act(() => former.onGmDiscovery?.(null));
    expect(useSessionStore.getState().session?.organiserSystems).toEqual(gm.organiserSystems);
    unmount();
  });

  it('clears a stale Cycle 6 checkpoint when the authoritative GM projection omits it', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_id, _uid, next) => {
      handlers = next;
      return vi.fn();
    });
    useSessionStore.getState().setIdentity(
      { ...session, phase: 'active', currentTurn: 6,
        candidatePlanCheckpoint: { cycle: 6, planExists: true, checkedAt: '2026-09-22T12:00:00.000Z' } },
      player,
    );
    const { unmount } = render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => handlers?.onGmDiscovery?.({
      organiserSystems: { 'system-01': '0000' },
      candidatePlanCheckpoint: { cycle: 6, planExists: true, checkedAt: '2026-09-22T12:00:00.000Z' },
    }));
    expect(useSessionStore.getState().session?.candidatePlanCheckpoint).toBeDefined();
    act(() => handlers?.onGmDiscovery?.({ organiserSystems: { 'system-01': '0000' } }));
    expect(useSessionStore.getState().session?.candidatePlanCheckpoint).toBeUndefined();
    unmount();
  });

  it('keeps Voyage coordinates only while the current GM projection is fresh and monotonic', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_id, _uid, next) => {
      handlers = next;
      return vi.fn();
    });
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setGmInstance({
      id: 'bridge', sessionId: session.id, uid: player.uid,
      name: 'Bridge', deviceLabel: 'Desktop', claimedAt: '2026-01-01T00:00:00.000Z',
    });
    const { unmount } = render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    const movement = (coordinate: string, revision: number) => ({
      id: 'voyage-33-0' as const, coordinate, revision, jumpState: { lastJumpTurn: 2 },
    });
    const privateView = (extra: Record<string, unknown> = {}) => ({
      voyage33MovementAuthority: 'current' as const,
      voyage33MovementSessionId: session.id,
      ...extra,
    });

    // A server-backed GM document is buffered until the session identity is
    // also fresh; an idle/cached workspace cannot expose a private coordinate.
    act(() => handlers?.onGmDiscovery?.(privateView({ voyage33Movement: movement('1413', 2) })));
    expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();
    expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(false);
    act(() => handlers?.onSessionFreshness?.(true));
    expect(useSessionStore.getState().session?.voyage33Movement).toEqual(movement('1413', 2));
    expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(true);

    // Navigation rebuilds are partial field owners. They must preserve the
    // accepted Voyage projection while refreshing the rest of the GM view.
    act(() => handlers?.onGmDiscovery?.(privateView({
      voyage33MovementAuthority: 'omitted',
      shipGalacticCoordinates: { aegis: '5143' },
    })));
    expect(useSessionStore.getState().session?.voyage33Movement).toEqual(movement('1413', 2));
    expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(true);

    act(() => handlers?.onGmDiscovery?.(privateView({
      voyage33Movement: movement('1413', 2),
      shipGalacticCoordinates: { aegis: '5143' },
    })));
    expect(useSessionStore.getState().session?.voyage33Movement).toEqual(movement('1413', 2));

    // A complete current view with no Voyage state is an authoritative empty
    // result. A lower movement revision cannot restore an older coordinate.
    act(() => handlers?.onGmDiscovery?.(privateView({})));
    expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();
    expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(true);
    act(() => handlers?.onGmDiscovery?.(privateView({ voyage33Movement: movement('0000', 1) })));
    expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();

    act(() => handlers?.onGmDiscovery?.(privateView({ voyage33Movement: movement('1413', 3) })));
    expect(useSessionStore.getState().session?.voyage33Movement).toEqual(movement('1413', 3));
    act(() => handlers?.onSessionFreshness?.(false));
    expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();
    act(() => handlers?.onGmDiscovery?.(privateView({ voyage33Movement: movement('1413', 3) })));
    expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();
    act(() => handlers?.onSessionFreshness?.(true));
    expect(useSessionStore.getState().session?.voyage33Movement).toEqual(movement('1413', 3));
    act(() => handlers?.onGmDiscovery?.(null));
    expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();
    expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(false);
    unmount();
  });

  it.each(['replacement', 'loss-and-reclaim'] as const)(
    'reauthorizes unchanged private Voyage data after a named GM claim %s', async (change) => {
      const listeners: Array<Parameters<typeof subscribeSessionState>[2]> = [];
      const unsubscriptions: Array<ReturnType<typeof vi.fn>> = [];
      vi.mocked(subscribeSessionState).mockImplementation((_id, _uid, handlers) => {
        listeners.push(handlers);
        const unsubscribe = vi.fn();
        unsubscriptions.push(unsubscribe);
        return unsubscribe;
      });
      useSessionStore.getState().setIdentity(session, player);
      const instance = {
        id: 'bridge', sessionId: session.id, uid: player.uid,
        name: 'Bridge', deviceLabel: 'Desktop', claimedAt: '2026-01-01T00:00:00.000Z',
      };
      useSessionStore.getState().setGmInstance(instance);
      const { unmount } = render(<App />);
      await waitFor(() => expect(listeners).toHaveLength(1));
      const oldListener = listeners[0]!;
      const movement = { id: 'voyage-33-0' as const, coordinate: '1413', revision: 2, jumpState: {} };
      const privateView = {
        voyage33MovementAuthority: 'current' as const,
        voyage33MovementSessionId: session.id,
        voyage33Movement: movement,
      };
      act(() => {
        oldListener.onGmDiscovery?.(privateView);
        oldListener.onSessionFreshness?.(true);
      });
      expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(true);

      if (change === 'loss-and-reclaim') {
        act(() => useSessionStore.getState().setGmInstance(null));
        expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(false);
        await waitFor(() => expect(listeners).toHaveLength(2));
        act(() => oldListener.onGmDiscovery?.(privateView));
        expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();
      }
      const superseded = [...listeners];
      act(() => useSessionStore.getState().setGmInstance({ ...instance, id: 'new-bridge' }));
      expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(false);
      await waitFor(() => expect(listeners).toHaveLength(superseded.length + 1));
      expect(unsubscriptions[0]).toHaveBeenCalledOnce();
      act(() => superseded.forEach(listener => {
        listener.onGmDiscovery?.(privateView);
        listener.onSessionFreshness?.(true);
      }));
      expect(useSessionStore.getState().session?.voyage33Movement).toBeUndefined();
      expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(false);

      // The same document is sufficient once a new server-authorized callback
      // arrives; restoring the previous claim's buffered view is insufficient.
      const current = listeners.at(-1)!;
      act(() => current.onGmDiscovery?.(privateView));
      act(() => current.onSessionFreshness?.(true));
      expect(useSessionStore.getState().session?.voyage33Movement).toEqual(movement);
      expect(useSessionStore.getState().voyage33MovementProjectionFresh).toBe(true);
      unmount();
    },
  );

  it('joins the public pursuit marker to protected GM authority in either listener order and clears it in either order', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_id, _uid, next) => {
      handlers = next;
      return vi.fn();
    });
    useSessionStore.getState().setIdentity({ ...session, phase: 'active', currentTurn: 3 }, player);
    const { unmount } = render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    const marker = {
      type: 'pursuit-emergency-window' as const, status: 'awaiting-gm-decision' as const,
      cycle: 3, openedAt: '2026-09-28T12:00:00.000Z',
    };
    const authority = {
      ...marker, navigationRevision: 42, groupIds: ['fleet-1'],
    };

    act(() => handlers?.onGmDiscovery?.({ pursuitEmergencyWindowAuthority: authority }));
    expect(useSessionStore.getState().session?.pursuitEmergencyWindowAuthority).toBeUndefined();
    act(() => handlers?.onSession({ ...session, phase: 'active', currentTurn: 3,
      pursuitEmergencyWindow: marker }));
    expect(useSessionStore.getState().session?.pursuitEmergencyWindowAuthority).toEqual(authority);

    act(() => handlers?.onGmDiscovery?.({}));
    expect(useSessionStore.getState().session?.pursuitEmergencyWindow).toEqual(marker);
    expect(useSessionStore.getState().session?.pursuitEmergencyWindowAuthority).toBeUndefined();

    act(() => handlers?.onGmDiscovery?.({ pursuitEmergencyWindowAuthority: authority }));
    expect(useSessionStore.getState().session?.pursuitEmergencyWindowAuthority).toEqual(authority);
    act(() => handlers?.onSession({ ...session, phase: 'active', currentTurn: 3 }));
    expect(useSessionStore.getState().session?.pursuitEmergencyWindowAuthority).toBeUndefined();

    act(() => handlers?.onSession({ ...session, phase: 'active', currentTurn: 3,
      pursuitEmergencyWindow: marker }));
    expect(useSessionStore.getState().session?.pursuitEmergencyWindowAuthority).toBeUndefined();
    act(() => handlers?.onGmDiscovery?.({ pursuitEmergencyWindowAuthority: authority }));
    expect(useSessionStore.getState().session?.pursuitEmergencyWindowAuthority).toEqual(authority);
    unmount();
  });

  it('keeps the GM fleet projection through own-discovery and public-header updates', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_id, _uid, next) => {
      handlers = next;
      return vi.fn();
    });
    useSessionStore.getState().setIdentity(session, { ...player, role: 'player' });
    const { unmount } = render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    const gm = {
      shipGalacticCoordinates: { aegis: '5143', dione: '8378' },
      shipNavigationLogs: { aegis: [], dione: [] },
      organiserSystems: { 'system-02': '5143', 'system-17': '8378' },
      organiserSites: {}, pursuitDistances: { aegis: 1, dione: 6 },
    };
    const own = {
      groupId: 'fleet-1', shipId: 'aegis', currentCoordinate: '5143',
      knownCoordinates: ['0000', '5143'], knownSystems: { 'system-02': '5143' },
      navigationLogs: [], pursuitDistance: 1, revision: 2,
    };
    act(() => handlers?.onGmDiscovery?.(gm));
    expect(useSessionStore.getState().session?.organiserSystems).toBeUndefined();
    const previousHandlers = handlers;
    act(() => handlers?.onPlayer(player));
    await waitFor(() => expect(handlers).not.toBe(previousHandlers));
    act(() => {
      handlers?.onGmDiscovery?.(gm);
      handlers?.onPlayerDiscovery?.(own);
      handlers?.onSession({ ...session, currentTurn: 3 });
    });
    expect(useSessionStore.getState().session).toMatchObject({ ...gm, playerDiscovery: own, currentTurn: 3 });
    act(() => handlers?.onPlayerDiscovery?.(null));
    expect(useSessionStore.getState().session).toMatchObject(gm);
    expect(useSessionStore.getState().session?.playerDiscovery).toBeUndefined();
    unmount();
  });

  it('buffers Wolf Cult intelligence until its private card arrives and clears it on demotion', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_id, _uid, next) => {
      handlers = next;
      return vi.fn();
    });
    const cultPlayer = { ...player, role: 'player' as const, assignedRoleId: 'admiral' };
    const intelligence: WolfCultIntelligence = {
      sessionId: 's1', recipientUid: 'u1', revision: 1,
      fortressCoordinate: '4454', suppliesCoordinate: '1964',
      agentUid: 'u3', codeWord: 'NIGHTFALL', label: 'WOLF INTEL',
    };
    useSessionStore.getState().setIdentity(session, cultPlayer);

    const { unmount } = render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => handlers?.onWolfCultIntelligence?.(intelligence));
    expect(useSessionStore.getState().wolfCultIntelligence).toBeNull();

    act(() => handlers?.onPrivateLoyalty?.({ kind: 'wolf-cult', suspicion: 15 }));
    expect(useSessionStore.getState().wolfCultIntelligence).toEqual(intelligence);

    act(() => handlers?.onPrivateLoyalty?.({ kind: 'wolf-agent', suspicion: 0 }));
    expect(useSessionStore.getState().wolfCultIntelligence).toBeNull();
    act(() => handlers?.onWolfCultIntelligence?.(intelligence));
    expect(useSessionStore.getState().wolfCultIntelligence).toBeNull();
    unmount();
  });

  it('binds private discovery to the current assigned or replacement vessel', async () => {
    const handlers: Array<Parameters<typeof subscribeSessionState>[2]> = [];
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers.push(nextHandlers);
      return vi.fn();
    });
    const dionePlayer: Player = { ...player, role: 'player', assignedRoleId: 'dione-captain' };
    const shepherdPlayer: Player = {
      ...dionePlayer,
      replacementRoleId: 'rosal-militia-leader',
    };
    const dioneProjection = {
      groupId: 'fleet-1', shipId: 'dione', currentCoordinate: '5143',
      knownCoordinates: ['0000', '5143'], knownSystems: {}, pursuitDistance: 1,
      navigationLogs: [], revision: 2,
    };
    const shepherdProjection = {
      ...dioneProjection, shipId: 'shepherd' as const, currentCoordinate: '1413', revision: 3,
    };
    useSessionStore.getState().setIdentity(session, dionePlayer);
    const { unmount } = render(<App />);
    await waitFor(() => expect(handlers).toHaveLength(1));

    act(() => handlers[0]?.onPlayerDiscovery?.(dioneProjection));
    expect(useSessionStore.getState().session?.shipGalacticCoordinates).toEqual({ dione: '5143' });

    act(() => handlers[0]?.onPlayer?.(shepherdPlayer));
    expect(useSessionStore.getState().session?.shipGalacticCoordinates).toBeUndefined();
    expect(useSessionStore.getState().session?.shipNavigationLogs).toBeUndefined();

    // The old listener may still deliver a callback while Firestore tears it down.
    act(() => handlers[0]?.onPlayerDiscovery?.(dioneProjection));
    expect(useSessionStore.getState().session?.playerDiscovery).toBeUndefined();
    act(() => handlers[0]?.onPlayerDiscovery?.(shepherdProjection));
    expect(useSessionStore.getState().session?.playerDiscovery?.shipId).toBe('shepherd');
    expect(useSessionStore.getState().session?.shipGalacticCoordinates).toEqual({ shepherd: '1413' });

    act(() => handlers.at(-1)?.onPlayer?.({
      ...shepherdPlayer,
      replacementRoleId: null,
      replacementStatus: 'awaiting-re-role',
      seatId: null,
      activeConsoleRoleId: null,
    }));
    expect(useSessionStore.getState().session?.playerDiscovery).toBeUndefined();
    expect(useSessionStore.getState().session?.shipGalacticCoordinates).toBeUndefined();
    act(() => handlers.at(-1)?.onPlayerDiscovery?.(dioneProjection));
    expect(useSessionStore.getState().session?.playerDiscovery).toBeUndefined();
    unmount();
  });

  it('clears historical loyalty projections and rejects late private callbacks while awaiting a new role', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    const member: Player = {
      ...player, role: 'player', assignedRoleId: 'admiral', replacementRoleId: null,
    };
    const intelligence: WolfCultIntelligence = {
      sessionId: 's1', recipientUid: 'u1', revision: 1,
      fortressCoordinate: '4454', suppliesCoordinate: '1964',
      agentUid: 'u3', codeWord: 'NIGHTFALL', label: 'WOLF INTEL',
    };
    const vision: ArbourVision = {
      sessionId: 's1', recipientUid: 'u1', revision: 1,
      kind: 'danger', text: 'Stored vision', label: 'FACILITATOR CALL',
    };
    useSessionStore.getState().setIdentity(session, member);
    useSessionStore.getState().setPrivateLoyalty({ kind: 'wolf-cult', suspicion: 15 });
    useSessionStore.getState().setWolfCultIntelligence(intelligence);
    useSessionStore.getState().setArbourVision(vision);

    const { unmount } = render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => handlers?.onPlayer?.({
      ...member, replacementStatus: 'awaiting-re-role',
      activeConsoleRoleId: null, seatId: null,
    }));

    expect(useSessionStore.getState().privateLoyalty).toBeNull();
    expect(useSessionStore.getState().wolfCultIntelligence).toBeNull();
    expect(useSessionStore.getState().arbourVision).toBeNull();

    act(() => {
      handlers?.onPrivateLoyalty?.({ kind: 'wolf-cult', suspicion: 15 });
      handlers?.onWolfCultIntelligence?.(intelligence);
      handlers?.onArbourVision?.(vision);
    });
    expect(useSessionStore.getState().privateLoyalty).toBeNull();
    expect(useSessionStore.getState().wolfCultIntelligence).toBeNull();
    expect(useSessionStore.getState().arbourVision).toBeNull();
    unmount();
  });

  it('starts and tears down the census at authoritative GM promotion and demotion', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    const censusCallbacks: Array<(next: LoyaltyCensus | null) => void> = [];
    const censusUnsubscribe = vi.fn();
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    vi.mocked(subscribeLoyaltyCensus).mockImplementation((_sessionId, onCensus) => {
      censusCallbacks.push(onCensus);
      return censusUnsubscribe;
    });
    const member = { ...player, role: 'player' as const };
    const receipt = {
      source: 'routine-start', playerCount: 8, mode: 'base', rosterIds: ['admiral'],
      pressEligibility: {}, excludedGmCount: 1, wolfCount: 1 as const,
      wolfRule: 'one-wolf-at-8-13', selectedWolfRoleIds: ['admiral'],
      eligibleRoleIds: ['admiral'], orderedModifiers: [], resultCount: 1,
      loyaltySource: 'automatic-default' as const, request: {}, expectedSetupRevision: 0,
      committedSetupRevision: 1, actorUid: 'u1', serverTime: '2026-01-01T00:00:00.000Z',
      event: 'game-started',
    } satisfies SetupReceipt;
    useSessionStore.getState().setIdentity(session, member);

    const { unmount } = render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => {
      handlers?.onPlayer(member);
      handlers?.onPlayerFreshness?.(true);
    });
    expect(subscribeLoyaltyCensus).not.toHaveBeenCalled();

    const memberHandlers = handlers;
    act(() => {
      handlers?.onPlayer(player);
      handlers?.onPlayerFreshness?.(true);
    });
    await waitFor(() => expect(handlers).not.toBe(memberHandlers));
    act(() => {
      handlers?.onPlayer(player);
      handlers?.onPlayerFreshness?.(true);
    });
    await waitFor(() => expect(subscribeSessionState).toHaveBeenCalledTimes(2));
    act(() => handlers?.onPlayerFreshness?.(true));
    expect(subscribeLoyaltyCensus).toHaveBeenCalledWith('s1', expect.any(Function));
    act(() => censusCallbacks.at(-1)?.({
      revision: 4,
      entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 7 }],
    }));
    expect(useSessionStore.getState().gmLoyaltyCensus).toMatchObject({ revision: 4 });
    const ownDiscovery = {
      groupId: 'fleet-1', shipId: 'aegis', currentCoordinate: '5143',
      knownCoordinates: ['0000', '5143'], knownSystems: { 'system-01': '0000', 'system-02': '5143' },
      pursuitDistance: 1, navigationLogs: [], revision: 2,
    };
    act(() => handlers?.onSession?.({
      ...session,
      playerDiscovery: ownDiscovery,
      shipGalacticCoordinates: { aegis: '5143', dione: '8378' },
      shipNavigationLogs: { aegis: [], dione: [] },
      organiserSystems: { 'system-01': '0000', 'system-02': '5143' },
      organiserSites: { '5143': { code: 'DIONE', name: 'Dione', candidate: false, summary: 'GM-only' } },
      pursuitDistances: { aegis: 1, dione: 6 },
    }));
    act(() => handlers?.onSetupReceipt?.(receipt));
    expect(useSessionStore.getState().gmSetupReceipt).toEqual(receipt);

    act(() => {
      handlers?.onPlayer(member);
      handlers?.onPlayerFreshness?.(true);
    });
    expect(useSessionStore.getState().session?.playerDiscovery).toEqual(ownDiscovery);
    expect(useSessionStore.getState().session?.shipGalacticCoordinates).toEqual({ aegis: '5143' });
    expect(useSessionStore.getState().session?.shipNavigationLogs).toEqual({ aegis: [] });
    expect(useSessionStore.getState().session?.organiserSystems).toBeUndefined();
    expect(useSessionStore.getState().session?.organiserSites).toBeUndefined();
    expect(useSessionStore.getState().session?.pursuitDistances).toBeUndefined();
    act(() => handlers?.onGmDiscovery?.({
      shipGalacticCoordinates: { dione: '8378' }, shipNavigationLogs: { dione: [] },
      organiserSystems: { 'system-17': '8378' }, organiserSites: {}, pursuitDistances: { dione: 6 },
    }));
    expect(useSessionStore.getState().session?.shipGalacticCoordinates).toEqual({ aegis: '5143' });
    expect(useSessionStore.getState().session?.organiserSystems).toBeUndefined();
    expect(useSessionStore.getState().gmLoyaltyCensus).toBeNull();
    expect(useSessionStore.getState().gmSetupReceipt).toBeNull();
    act(() => censusCallbacks.at(-1)?.({
      revision: 5,
      entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 99 }],
    }));
    expect(useSessionStore.getState().gmLoyaltyCensus).toBeNull();
    act(() => handlers?.onSetupReceipt?.(receipt));
    expect(useSessionStore.getState().gmSetupReceipt).toBeNull();

    unmount();
    expect(censusUnsubscribe).toHaveBeenCalled();
    act(() => censusCallbacks.at(-1)?.({
      revision: 6,
      entries: [{ uid: 'u2', kind: 'wolf-agent', suspicion: 100 }],
    }));
    expect(useSessionStore.getState().gmLoyaltyCensus).toBeNull();
  });

  it('holds a new own brief until the matching player assignment arrives', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    const oldPlayer: Player = { ...player, assignedRoleId: 'admiral' };
    const nextPlayer: Player = { ...player, assignedRoleId: 'executive-officer' };
    const nextBrief: RoleBrief = {
      assignmentUid: 'u1',
      roleId: 'executive-officer',
      roleName: 'Executive Officer',
      vesselName: 'AEGIS',
      text: 'Run AEGIS maintenance.',
      commonRules: 'Follow the common rules.',
      setupRevision: 2,
    };
    useSessionStore.getState().setIdentity(session, oldPlayer);

    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());

    act(() => handlers?.onRoleBrief?.(nextBrief));
    expect(useSessionStore.getState().roleBrief).toBeNull();

    act(() => handlers?.onPlayer(nextPlayer));
    expect(useSessionStore.getState().roleBrief).toEqual(nextBrief);
  });

  // #671: claiming the Press clears assignedRoleId, so the Press holder is
  // known by the Press console the server granted, not by an assignment.
  describe('Press holder brief', () => {
    const pressBrief: RoleBrief = {
      assignmentUid: 'u1', roleId: 'press-officer', roleName: 'Press Officer',
      vesselName: 'SNN Press Shuttle', text: 'Report what the fleet does.',
      commonRules: 'Follow the common rules.', setupRevision: 1,
    };
    const activeSession: GameSession = { ...session, phase: 'active', pressClaimed: true };
    const pressHolder: Player = {
      ...player, displayName: 'Press', role: 'player', assignedRoleId: null,
      activeConsoleRoleId: 'press-officer',
    };

    function renderWithHandlers(me: Player) {
      let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
      vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
        handlers = nextHandlers;
        return vi.fn();
      });
      window.location.hash = '#/console';
      useSessionStore.getState().setIdentity(activeSession, me);
      useSessionStore.getState().setMode('console');
      render(<App />);
      return () => handlers;
    }

    it('shows the Press holder the brief link and opens the brief dealt to them', async () => {
      const user = userEvent.setup();
      const handlers = renderWithHandlers(pressHolder);
      await waitFor(() => expect(handlers()).toBeDefined());

      act(() => handlers()?.onRoleBrief?.(pressBrief));
      expect(useSessionStore.getState().roleBrief).toEqual(pressBrief);

      const assignment = await screen.findByRole('region', { name: 'Your private casting assignment' });
      expect(within(assignment).getByRole('heading', { name: 'Press Officer' })).toBeVisible();
      expect(assignment).not.toHaveTextContent('Report what the fleet does.');
      await user.click(within(assignment).getByRole('link', { name: 'Open private brief' }));

      expect(await screen.findByRole('heading', { level: 1, name: 'Press Officer' })).toBeVisible();
      expect(screen.getByText('Report what the fleet does.')).toBeVisible();
      expect(window.location.hash).toBe('#/brief');
      await user.click(screen.getByRole('link', { name: 'Back to stations' }));
      expect(await screen.findByRole('region', { name: 'Your private casting assignment' })).toBeVisible();
      expect(window.location.hash).toBe('#/console');
    });

    it('withholds the press-officer brief from a player without the Press console, and clears it on release', async () => {
      const handlers = renderWithHandlers({ ...pressHolder, activeConsoleRoleId: null });
      await waitFor(() => expect(handlers()).toBeDefined());

      // Not the Press holder: the projection is held, never shown.
      act(() => handlers()?.onRoleBrief?.(pressBrief));
      expect(useSessionStore.getState().roleBrief).toBeNull();

      // The server grants the Press console: the held brief is shown.
      act(() => handlers()?.onPlayer(pressHolder));
      expect(useSessionStore.getState().roleBrief).toEqual(pressBrief);
      expect(await screen.findByRole('link', { name: 'Open private brief' })).toBeVisible();

      // The Press is released: the brief is withdrawn at once.
      act(() => handlers()?.onPlayer({ ...pressHolder, activeConsoleRoleId: null }));
      expect(useSessionStore.getState().roleBrief).toBeNull();
      await waitFor(() => expect(screen.queryByRole('link', { name: 'Open private brief' })).not.toBeInTheDocument());
    });

    // #671 N1: the brief document does not change when the same player
    // releases and re-claims the Press, so only a fresh listen delivers it.
    it('shows the brief link again when the same player re-claims the Press, without a reload', async () => {
      let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
      vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
        handlers = nextHandlers;
        // Like a fresh Firestore listen under the rules: the current Press
        // holder is delivered the brief dealt to them, anyone else nothing.
        const holdsPress = useSessionStore.getState().me?.activeConsoleRoleId === 'press-officer';
        queueMicrotask(() => nextHandlers.onRoleBrief?.(holdsPress ? pressBrief : null));
        return vi.fn();
      });
      window.location.hash = '#/console';
      useSessionStore.getState().setIdentity(activeSession, pressHolder);
      useSessionStore.getState().setMode('console');
      render(<App />);
      expect(await screen.findByRole('link', { name: 'Open private brief' })).toBeVisible();

      act(() => handlers?.onPlayer({ ...pressHolder, activeConsoleRoleId: null }));
      await waitFor(() => expect(screen.queryByRole('link', { name: 'Open private brief' })).not.toBeInTheDocument());

      act(() => handlers?.onPlayer(pressHolder));
      expect(await screen.findByRole('link', { name: 'Open private brief' })).toBeVisible();
      expect(useSessionStore.getState().roleBrief).toEqual(pressBrief);
    });
  });

  it('rejects role briefs and Commissar authority while pending re-role retains stale pointers', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    const pendingCaptain: Player = {
      ...player, role: 'player', assignedRoleId: 'icebreaker-captain',
      activeConsoleRoleId: 'icebreaker-captain', replacementRoleId: null,
      replacementStatus: 'awaiting-re-role',
    };
    const brief: RoleBrief = {
      assignmentUid: 'u1', roleId: 'icebreaker-captain', roleName: 'Captain',
      vesselName: 'Icebreaker', text: 'Command Icebreaker.', commonRules: 'Follow the common rules.',
      setupRevision: 2,
    };
    const authority: CommissarPurgeAuthority = {
      sessionId: 's1', role: 'captain', revision: 1,
      captainRoleId: 'icebreaker-captain', shipId: 'icebreaker', consented: true,
      consentTurn: 1, consentVesselRevision: 0, usedThisTurn: false,
    };
    useSessionStore.getState().setIdentity({
      ...session, phase: 'active', activeVesselIds: ['icebreaker'],
      activeRoleIds: ['icebreaker-captain'],
    }, pendingCaptain);
    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());

    act(() => handlers?.onRoleBrief?.(brief));
    act(() => handlers?.onCommissarPurgeAuthority?.(authority));
    expect(useSessionStore.getState().roleBrief).toBeNull();
    expect(useSessionStore.getState().commissarPurgeAuthority).toBeNull();
  });

  it('rejects late Commissar authority callbacks across captain and replacement transitions', async () => {
    const subscriptions: Array<Parameters<typeof subscribeSessionState>[2]> = [];
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      subscriptions.push(nextHandlers);
      return vi.fn();
    });
    const sessionWithFleet: GameSession = {
      ...session,
      phase: 'active',
      activeVesselIds: ['icebreaker'],
      activeRoleIds: ['icebreaker-captain'],
    };
    const captain: Player = {
      ...player, role: 'player', assignedRoleId: 'icebreaker-captain',
      activeConsoleRoleId: 'icebreaker-captain', replacementRoleId: null,
    };
    const commissar: Player = {
      ...captain, activeConsoleRoleId: null, replacementRoleId: 'commissar',
    };
    const captainAuthority: CommissarPurgeAuthority = {
      sessionId: 's1', role: 'captain', revision: 1,
      captainRoleId: 'icebreaker-captain', shipId: 'icebreaker', consented: true,
      consentTurn: 1, consentVesselRevision: 0, usedThisTurn: false,
    };
    const commissarAuthority: CommissarPurgeAuthority = {
      sessionId: 's1', role: 'commissar', revision: 2, consents: {}, ledger: {},
    };
    useSessionStore.getState().setIdentity(sessionWithFleet, captain);
    render(<App />);
    await waitFor(() => expect(subscriptions).toHaveLength(1));

    act(() => subscriptions[0]?.onPlayer(captain));
    act(() => subscriptions[0]?.onCommissarPurgeAuthority?.(captainAuthority));
    expect(useSessionStore.getState().commissarPurgeAuthority).toEqual(captainAuthority);

    act(() => subscriptions[0]?.onPlayer(commissar));
    expect(useSessionStore.getState().commissarPurgeAuthority).toBeNull();
    act(() => subscriptions[0]?.onCommissarPurgeAuthority?.(captainAuthority));
    expect(useSessionStore.getState().commissarPurgeAuthority).toBeNull();

    await waitFor(() => expect(subscriptions).toHaveLength(2));
    act(() => subscriptions[1]?.onCommissarPurgeAuthority?.(commissarAuthority));
    expect(useSessionStore.getState().commissarPurgeAuthority).toEqual(commissarAuthority);
    act(() => subscriptions[1]?.onPlayer(captain));
    expect(useSessionStore.getState().commissarPurgeAuthority).toBeNull();
    await waitFor(() => expect(subscriptions).toHaveLength(3));
    act(() => subscriptions[1]?.onCommissarPurgeAuthority?.(commissarAuthority));
    expect(useSessionStore.getState().commissarPurgeAuthority).toBeNull();
  });

  it('rebinds the production authority listener after denied eligibility and keeps later updates current', async () => {
    const subscriptions: Array<Parameters<typeof subscribeSessionState>[2]> = [];
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      subscriptions.push(nextHandlers);
      return vi.fn();
    });
    const sessionWithFleet: GameSession = {
      ...session,
      phase: 'active',
      activeVesselIds: ['icebreaker'],
      activeRoleIds: ['icebreaker-captain'],
    };
    const ineligible: Player = {
      ...player, role: 'player', assignedRoleId: 'press-officer',
      activeConsoleRoleId: 'press-officer', replacementRoleId: null,
    };
    const captain: Player = {
      ...ineligible, assignedRoleId: 'icebreaker-captain',
      activeConsoleRoleId: 'icebreaker-captain',
    };
    const authority: CommissarPurgeAuthority = {
      sessionId: 's1', role: 'captain', revision: 1,
      captainRoleId: 'icebreaker-captain', shipId: 'icebreaker', consented: true,
      consentTurn: 1, consentVesselRevision: 0, usedThisTurn: false,
    };
    useSessionStore.getState().setIdentity(sessionWithFleet, ineligible);
    const { unmount } = render(<App />);
    await waitFor(() => expect(subscriptions).toHaveLength(1));

    // A permission-denied private read ends the first Firestore listener. The
    // live player projection makes the same UID eligible and must register a
    // fresh production listener rather than relying on a one-shot refresh.
    act(() => subscriptions[0]?.onError?.());
    act(() => subscriptions[0]?.onPlayer(captain));
    await waitFor(() => expect(subscriptions).toHaveLength(2));

    // A queued callback from the denied listener cannot restore authority.
    act(() => subscriptions[0]?.onCommissarPurgeAuthority?.(authority));
    expect(useSessionStore.getState().commissarPurgeAuthority).toBeNull();

    // The rebound listener receives the absent projection first, then the
    // server-created document and its later update without another refresh.
    act(() => subscriptions[1]?.onCommissarPurgeAuthority?.(null));
    act(() => subscriptions[1]?.onCommissarPurgeAuthority?.(authority));
    expect(useSessionStore.getState().commissarPurgeAuthority).toEqual(authority);
    const updatedAuthority = { ...authority, revision: 2, consented: false };
    act(() => subscriptions[1]?.onCommissarPurgeAuthority?.(updatedAuthority));
    expect(useSessionStore.getState().commissarPurgeAuthority).toEqual(updatedAuthority);

    // Demotion clears the accepted projection; a queued late update from the
    // old eligible listener remains rejected after the role transition.
    act(() => subscriptions[1]?.onPlayer(ineligible));
    expect(useSessionStore.getState().commissarPurgeAuthority).toBeNull();
    act(() => subscriptions[1]?.onCommissarPurgeAuthority?.(updatedAuthority));
    expect(useSessionStore.getState().commissarPurgeAuthority).toBeNull();
    unmount();
  });

  it('drops a buffered brief when the player projection changes again first', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    const oldPlayer: Player = { ...player, assignedRoleId: 'admiral' };
    const nextPlayer: Player = { ...player, assignedRoleId: 'executive-officer' };
    const nextBrief: RoleBrief = {
      assignmentUid: 'u1',
      roleId: 'executive-officer',
      roleName: 'Executive Officer',
      vesselName: 'AEGIS',
      text: 'Run AEGIS maintenance.',
      commonRules: 'Follow the common rules.',
      setupRevision: 2,
    };
    useSessionStore.getState().setIdentity(session, oldPlayer);

    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => handlers?.onRoleBrief?.(nextBrief));
    act(() => handlers?.onPlayer({ ...oldPlayer, assignedRoleId: 'icebreaker-miner' }));
    act(() => handlers?.onPlayer(nextPlayer));
    expect(useSessionStore.getState().roleBrief).toBeNull();

    act(() => handlers?.onRoleBrief?.(nextBrief));
    expect(useSessionStore.getState().roleBrief).toEqual(nextBrief);
  });

  it('clears a pending or displayed brief when assignment authority is lost', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    const assignedPlayer: Player = { ...player, assignedRoleId: 'admiral' };
    const brief: RoleBrief = {
      assignmentUid: 'u1',
      roleId: 'admiral',
      roleName: 'Admiral',
      vesselName: 'AEGIS',
      text: 'Coordinate AEGIS.',
      commonRules: 'Follow the common rules.',
      setupRevision: 1,
    };
    useSessionStore.getState().setIdentity(session, assignedPlayer);

    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => handlers?.onRoleBrief?.(brief));
    expect(useSessionStore.getState().roleBrief).toEqual(brief);

    act(() => handlers?.onRoleBrief?.({ ...brief, assignmentUid: 'u2' }));
    expect(useSessionStore.getState().roleBrief).toBeNull();

    act(() => handlers?.onPlayer({ ...assignedPlayer, assignedRoleId: null }));
    expect(useSessionStore.getState().roleBrief).toBeNull();

    act(() => handlers?.onRoleBrief?.(brief));
    expect(useSessionStore.getState().roleBrief).toBeNull();
    act(() => handlers?.onRoleBrief?.(null));
    expect(useSessionStore.getState().roleBrief).toBeNull();
  });

  it('holds an Arbour call until private loyalty arrives and clears it on loyalty loss', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    const vision: ArbourVision = {
      sessionId: 's1', recipientUid: 'u1', revision: 1, kind: 'danger',
      text: 'There is danger at the relay.', label: 'FACILITATOR CALL',
    };
    const arbourPlayer: Player = { ...player, role: 'player', assignedRoleId: 'admiral' };
    useSessionStore.getState().setIdentity(session, arbourPlayer);
    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());

    act(() => handlers?.onArbourVision?.(vision));
    expect(useSessionStore.getState().arbourVision).toBeNull();
    act(() => handlers?.onPrivateLoyalty?.({ kind: 'universal-arbour', suspicion: 10 }));
    expect(useSessionStore.getState().arbourVision).toEqual(vision);
    act(() => handlers?.onPrivateLoyalty?.(null));
    expect(useSessionStore.getState().arbourVision).toBeNull();
  });

  it('does not replay a delayed former Arbour call after loyalty changes', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    const oldVision: ArbourVision = {
      sessionId: 's1', recipientUid: 'u1', revision: 1, kind: 'danger',
      text: 'Former holder call.', label: 'FACILITATOR CALL',
    };
    const currentVision: ArbourVision = {
      ...oldVision, revision: 2, text: 'Current holder call.',
    };
    useSessionStore.getState().setIdentity(session, { ...player, role: 'player' });

    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());

    // The first callback may race the private loyalty snapshot and is held.
    act(() => handlers?.onArbourVision?.(oldVision));
    expect(useSessionStore.getState().arbourVision).toBeNull();

    // Losing Arbour authority invalidates the held revision.
    act(() => handlers?.onPrivateLoyalty?.({ kind: 'fleet-loyalist', suspicion: 5 }));
    expect(useSessionStore.getState().arbourVision).toBeNull();

    // A delayed callback from the former holder must stay discarded.
    act(() => handlers?.onArbourVision?.(oldVision));
    expect(useSessionStore.getState().arbourVision).toBeNull();

    // Reacquiring Arbour starts a new generation without reviving old text.
    act(() => handlers?.onPrivateLoyalty?.({ kind: 'universal-arbour', suspicion: 10 }));
    expect(useSessionStore.getState().arbourVision).toBeNull();
    act(() => handlers?.onArbourVision?.(currentVision));
    expect(useSessionStore.getState().arbourVision).toEqual(currentVision);
  });

  it('retains a valid Arbour call across an entitlement snapshot before loyalty', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    const vision: ArbourVision = {
      sessionId: 's1', recipientUid: 'u1', revision: 1, kind: 'location',
      text: 'The relay is quiet.', label: 'FACILITATOR CALL',
    };
    const arbourPlayer: Player = { ...player, role: 'player', assignedRoleId: 'admiral' };
    useSessionStore.getState().setIdentity(session, arbourPlayer);

    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());

    act(() => handlers?.onArbourVision?.(vision));
    expect(useSessionStore.getState().arbourVision).toBeNull();

    // A same-user replacement projection clears the visible call but does
    // not revoke the still-authoritative loyalty candidate.
    act(() => handlers?.onPlayer?.({ ...arbourPlayer, replacementRoleId: 'vip-host' }));
    expect(useSessionStore.getState().arbourVision).toBeNull();

    // The unchanged Arbour card authorizes the retained revision without a
    // second vision document callback.
    act(() => handlers?.onPrivateLoyalty?.({ kind: 'universal-arbour', suspicion: 10 }));
    expect(useSessionStore.getState().arbourVision).toEqual(vision);
  });

  it('restores a displayed Arbour call across an entitlement snapshot', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    const vision: ArbourVision = {
      sessionId: 's1', recipientUid: 'u1', revision: 1, kind: 'danger',
      text: 'The relay is under threat.', label: 'FACILITATOR CALL',
    };
    const arbourPlayer: Player = { ...player, role: 'player', assignedRoleId: 'admiral' };
    useSessionStore.getState().setIdentity(session, arbourPlayer);

    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => handlers?.onPrivateLoyalty?.({ kind: 'universal-arbour', suspicion: 10 }));
    act(() => handlers?.onArbourVision?.(vision));
    expect(useSessionStore.getState().arbourVision).toEqual(vision);

    act(() => handlers?.onPlayer?.({ ...arbourPlayer, replacementRoleId: 'vip-host' }));
    expect(useSessionStore.getState().arbourVision).toBeNull();
    act(() => handlers?.onPrivateLoyalty?.({ kind: 'universal-arbour', suspicion: 10 }));
    expect(useSessionStore.getState().arbourVision).toEqual(vision);
  });

  it('keeps the current Arbour call through duplicate and older snapshots', async () => {
    let handlers: Parameters<typeof subscribeSessionState>[2] | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, nextHandlers) => {
      handlers = nextHandlers;
      return vi.fn();
    });
    const current: ArbourVision = {
      sessionId: 's1', recipientUid: 'u1', revision: 2, kind: 'suspicion',
      text: 'The signal is compromised.', label: 'FACILITATOR CALL',
    };
    const older: ArbourVision = { ...current, revision: 1, text: 'Older call.' };
    useSessionStore.getState().setIdentity(session, {
      ...player, role: 'player', assignedRoleId: 'admiral',
    });

    render(<App />);
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => handlers?.onPrivateLoyalty?.({ kind: 'universal-arbour', suspicion: 10 }));
    act(() => handlers?.onArbourVision?.(current));
    expect(useSessionStore.getState().arbourVision).toEqual(current);

    act(() => handlers?.onArbourVision?.(current));
    expect(useSessionStore.getState().arbourVision).toEqual(current);
    act(() => handlers?.onArbourVision?.(older));
    expect(useSessionStore.getState().arbourVision).toEqual(current);
  });

  it('renders cached session state while showing the existing red Offline indicator', async () => {
    let onFreshness: ((fresh: boolean) => void) | undefined;
    let onSession: ((next: GameSession) => void) | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, handlers) => {
      onFreshness = handlers.onSessionFreshness;
      onSession = handlers.onSession;
      return vi.fn();
    });
    useSessionStore.getState().setIdentity(session, player);

    render(<App />);
    await waitFor(() => expect(onFreshness).toBeDefined());

    act(() => {
      onSession?.({ ...session, name: 'Cached table' });
      onFreshness?.(false);
    });

    expect(useSessionStore.getState().session).toMatchObject({ name: 'Cached table' });
    expect(useSessionStore.getState().connection).toBe('offline');
    expect(screen.getByRole('status', { name: 'Fleet link offline' })).toHaveAttribute('data-status', 'red');
    expect(screen.getByRole('status', { name: 'Fleet link offline' })).toHaveTextContent('Offline');

    act(() => {
      onSession?.({ ...session, name: 'Server table' });
      onFreshness?.(true);
    });

    expect(useSessionStore.getState().session).toMatchObject({ name: 'Server table' });
    expect(useSessionStore.getState().connection).toBe('live');
    expect(screen.getByRole('status', { name: 'Fleet link connected // session active' })).toHaveAttribute('data-status', 'green');
  });

  it('returns a kicked browser to the launcher', async () => {
    let onKicked: (() => void) | undefined;
    vi.mocked(subscribeSessionState).mockImplementation((_sessionId, _uid, handlers) => {
      onKicked = handlers.onKicked;
      return vi.fn();
    });
    useSessionStore.getState().setIdentity(session, player);

    render(<App />);
    await waitFor(() => expect(onKicked).toBeDefined());

    act(() => onKicked?.());

    expect(await screen.findByRole('heading', { name: /Den of Wolves: New Eden/i }))
      .toBeInTheDocument();
    expect(useSessionStore.getState().session).toBeNull();
    expect(useSessionStore.getState().me).toBeNull();
  });

  it('never follows an unrecognized route restored from local storage', async () => {
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setMe(player);
    useSessionStore.getState().setLastRoute('https://example.invalid/escape');

    render(<App />);

    expect(
      await screen.findByRole('heading', { name: /stations and consoles/i }),
    ).toBeInTheDocument();
    expect(window.location.hash).toBe('#/console');
  });

  it.each([
    ['/roles', /stations and consoles/i, 'console'],
    ['/console', /stations and consoles/i, 'console'],
    ['/press', /snn.*system news network/i, 'press'],
  ] as const)('keeps the contact plot behind %s, not just the launcher', async (
    route,
    heading,
    mode,
  ) => {
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setMe(player);
    useSessionStore.getState().setMode(mode);
    useSessionStore.getState().setLastRoute(route);

    const { container } = render(<App />);

    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
    // Keep the plot geometry decorative while leaving the root available for
    // the conditional fleetwide Red Alert status.
    expect(container.querySelector('.contact-plot__rig')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('.contact-plot__red-alert-status')).toBeNull();
  });

  it('keeps the header, the settings menu and the board out of the screen fade', () => {
    useSessionStore.getState().setSession(session);
    render(<App />);

    // The fade wrapper is chrome with no role, name or text of its own.
    const fade = document.querySelector('.screen-fade');
    expect(fade).toHaveAttribute('data-phase', 'in');
    // The board is the room the interface sits in; it never crosses with it.
    expect(fade?.querySelector('.contact-plot')).toBeNull();
    // Header chrome persists across screens, and the settings menu lives in it.
    expect(fade?.querySelector('.app-header')).toBeNull();
    expect(fade?.contains(screen.getByRole('button', { name: /settings/i }))).toBe(false);
  });

  // #645 review T3: the App tells its console DRADIS when the member's role has ended, so the Wolf
  // Commander's console says why it shows no ship positions instead of a bare unavailable fix.
  it('tells the Wolf Commander\'s console DRADIS why it shows no ship positions', async () => {
    const wolfCommander: Player = {
      ...player, role: 'player', fleetGroupId: 'fleet-1', assignedRoleId: 'admiral', seatId: null,
      activeConsoleRoleId: null, replacementRoleId: 'wolf-commander', replacementStatus: null,
    };
    window.location.hash = '#/replacement/wolf-commander';
    useSessionStore.getState().setIdentity({ ...session, phase: 'active' }, wolfCommander);
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/replacement/wolf-commander');

    const { container } = render(<App />);

    // Compact, the reason is in its short form (review F5).
    expect(await screen.findByText('No positions. Your role serves no ship.')).toBeInTheDocument();
    expect(screen.queryByText('DRADIS // LOCAL FIX UNAVAILABLE')).not.toBeInTheDocument();
    expect(container.querySelector('.ship-plot')).toHaveAttribute('data-aboard', 'true');
  });

  it('shrinks the tactical display after joining a ship and zooms it with explicit controls', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/ships/capybara';
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/ships/capybara');

    const { container } = render(<App />);

    expect(await screen.findByRole('heading', { name: 'Capybara' })).toBeInTheDocument();
    const display = screen.getByRole('button', { name: /zoom into dradis panel/i });
    expect(screen.getByText('DRADIS // LOCAL PLOT')).toBeInTheDocument();
    const plot = container.querySelector('.contact-plot');
    expect(plot).toHaveAttribute('data-placement', 'widget');
    expect(plot).toHaveStyle({ '--plot-size': 'min(92cqi, 92cqb)' });

    await user.click(display);
    expect(screen.getByRole('button', { name: /close dradis/i })).toBeInTheDocument();
    expect(screen.getByText('DRADIS // ORIENTATION LOCKED')).toBeInTheDocument();
    expect(container.querySelector('.ship-plot')).toHaveAttribute('data-expanded', 'true');

    await user.click(screen.getByRole('button', { name: /close dradis/i }));
    expect(screen.getByRole('button', { name: /zoom into dradis panel/i })).toBeInTheDocument();
    expect(container.querySelector('.ship-plot')).toHaveAttribute('data-expanded', 'false');
    expect(SHIP_PLOT_RESIZE_MS).toBe(200);
    expect(container.querySelector('.ship-plot')).toHaveStyle({
      '--ship-plot-resize': '200ms',
    });
  });

  it('gives the SNN Press Shuttle the same minimized DRADIS instrument as ship consoles', async () => {
    window.location.hash = '#/press';
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/press');

    const { container } = render(<App />);

    expect(await screen.findByRole('heading', { name: /snn.*system news network/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /zoom into dradis panel/i })).toBeInTheDocument();
    expect(container.querySelector('.contact-plot')).toHaveAttribute('data-placement', 'widget');
  });

  // #645 (from #654): a late joiner held for placement while the fleet is split cannot take the Press. Typed
  // straight into the address bar, the Press route shows the same closed Press card as the role screen, with
  // the reason and a way back, not the Press console the server would then refuse.
  it('shows a held late joiner who types the Press route the closed Press card', async () => {
    const heldReason = 'Press opens once the facilitator places you in your part of the fleet.';
    window.location.hash = '#/press';
    useSessionStore.getState().setIdentity({
      ...session, phase: 'active', pressEnabled: true, fleetPartitionRevision: 2,
      broadcastAudience: { vesselIds: [] },
    }, { ...player, role: 'player', assignedRoleId: null, seatId: null, activeConsoleRoleId: null });
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/press');

    render(<App />);

    const card = await screen.findByRole('button', { name: /press officer/i });
    expect(card).toBeDisabled();
    expect(card).toHaveAccessibleDescription(heldReason);
    expect(screen.queryByRole('heading', { name: /snn.*system news network/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to stations' })).toHaveAttribute('href', '#/console');
    expect(window.location.hash).toBe('#/press');
  });

  // #645 review N4: the Press also answers at its shuttle alias. A held late joiner who opens it there gets the
  // same closed Press card as on #/press, with its reason and way back: no Press console, no console DRADIS, and
  // no claim of the Press for the server to refuse.
  it('shows a held late joiner on the Press shuttle alias the same closed Press card', async () => {
    const heldReason = 'Press opens once the facilitator places you in your part of the fleet.';
    vi.mocked(selectConsoleRole).mockClear();
    window.location.hash = '#/shuttles/snn-press-shuttle';
    useSessionStore.getState().setIdentity({
      ...session, phase: 'active', pressEnabled: true, fleetPartitionRevision: 2,
      broadcastAudience: { vesselIds: [] },
    }, { ...player, role: 'player', assignedRoleId: null, seatId: null, activeConsoleRoleId: null });
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/shuttles/snn-press-shuttle');

    const { container } = render(<App />);

    const card = await screen.findByRole('button', { name: /press officer/i });
    expect(card).toBeDisabled();
    expect(card).toHaveAccessibleDescription(heldReason);
    expect(screen.queryByRole('heading', { name: /snn.*system news network/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to stations' })).toHaveAttribute('href', '#/console');
    expect(container.querySelector('.ship-plot')).toHaveAttribute('data-aboard', 'false');
    expect(selectConsoleRole).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('#/shuttles/snn-press-shuttle');
  });

  // #645 (plot-views re-check O4): a console with no ship of its own used to centre its DRADIS on a default
  // ship (the AEGIS, or the Dione for the Press) and name it. It now marks no ship and says why.
  describe('a console DRADIS with no ship under it (#645 O4)', () => {
    const undocked = { ...session, shuttleDockings: [] };
    // 30 seconds into the fixture session's next automatic ambient window, after the real-time waiver and
    // motion acknowledgements. A contact count on these plots must not depend on the wall clock (review M1).
    const insideWindow = () => {
      for (let at = Date.now(), step = 0; step < 4; step += 1) {
        at = nextAmbientDradisChange(session, at) ?? Number.NaN;
        if (ambientDradisOccurrence(session, at + 30_000)?.source === 'automatic') return at + 30_000;
      }
      throw new Error('The fixture session has no automatic ambient window.');
    };

    it.each([
      ['an undocked shuttle', '#/shuttles/starlight', 'Starlight'],
      ['the undocked Press shuttle', '#/press', 'SNN Press Shuttle'],
    ] as const)('says %s is not docked, and names no default ship', async (_label, route, shuttleName) => {
      vi.useFakeTimers({ toFake: ['Date'], now: insideWindow() });
      const user = userEvent.setup();
      window.location.hash = route;
      useSessionStore.getState().setIdentity(undocked, player);
      useSessionStore.getState().setMode('console');
      useSessionStore.getState().setLastRoute(route.slice(1));

      const { container } = render(<App />);

      expect(await screen.findByText('No local fix. This shuttle is not docked.')).toBeInTheDocument();
      expect(container.querySelector('.contact-plot__origin')).toBeNull();
      expect(container.querySelectorAll('.contact-plot__tag')).toHaveLength(0);
      await user.click(screen.getByRole('button', { name: /zoom into dradis panel/i }));
      expect(screen.getByText(`Local fix unavailable. The ${shuttleName} is not docked with a ship.`)).toBeInTheDocument();
      expect(screen.queryByText(/GALACTIC COORDINATES/)).not.toBeInTheDocument();
    });

    it('says the union console has no ship of its own, and names no default ship', async () => {
      const user = userEvent.setup();
      const roleId = 'joint-engineering-shepherd-icebreaker';
      window.location.hash = `#/union/roles/${roleId}`;
      useSessionStore.getState().setIdentity(session, {
        ...player, role: 'player', assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId,
      });
      useSessionStore.getState().setMode('console');
      useSessionStore.getState().setLastRoute(`/union/roles/${roleId}`);

      const { container } = render(<App />);

      expect(await screen.findByRole('heading', { name: 'Joint Engineering Union' })).toBeInTheDocument();
      expect(screen.getByText('No local fix. This console has no ship.')).toBeInTheDocument();
      expect(container.querySelector('.contact-plot__origin')).toBeNull();
      await user.click(screen.getByRole('button', { name: /zoom into dradis panel/i }));
      expect(screen.getByText('Local fix unavailable. The Joint Engineering Union console has no ship of its own.'))
        .toBeInTheDocument();
    });

    // #645 review M1: 645-AS-O4 says a DRADIS with no ship draws no contacts, and that includes the
    // automatic unknown contact. The clock is fixed inside the fixture's next ambient window, and the docked
    // Press shows the window is open there.
    describe('inside an automatic ambient contact window', () => {
      const ambientTags = (container: HTMLElement) => container.querySelectorAll("[data-ambient='true']");
      const openConsole = (identity: GameSession, me: Player, route: string) => {
        vi.useFakeTimers({ toFake: ['Date'], now: insideWindow() });
        window.location.hash = `#${route}`;
        useSessionStore.getState().setIdentity(identity, me);
        useSessionStore.getState().setMode('console');
        useSessionStore.getState().setLastRoute(route);
        return render(<App />);
      };

      it('shows the automatic contact on a docked console DRADIS (control)', async () => {
        const { container } = openConsole({ ...session, shuttleDockings: [{
          shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: '2026-01-01T01:00:00.000Z',
        }] }, player, '/press');

        expect(await screen.findByRole('heading', { name: /snn.*system news network/i })).toBeInTheDocument();
        await waitFor(() => expect(ambientTags(container)).toHaveLength(1));
        expect(ambientTags(container)[0]).toHaveTextContent('UNKNOWN CONTACT');
      });

      it.each([
        ['an undocked shuttle', '/shuttles/starlight'],
        ['the undocked Press shuttle', '/press'],
      ] as const)('draws no automatic contact on %s', async (_label, route) => {
        const { container } = openConsole(undocked, player, route);

        expect(await screen.findByText('No local fix. This shuttle is not docked.')).toBeInTheDocument();
        expect(ambientTags(container)).toHaveLength(0);
        expect(container.querySelectorAll('.contact-plot__tag')).toHaveLength(0);
      });

      it('draws no automatic contact on the union console', async () => {
        const roleId = 'joint-engineering-shepherd-icebreaker';
        const { container } = openConsole(session, {
          ...player, role: 'player', assignedRoleId: roleId, seatId: roleId, activeConsoleRoleId: roleId,
        }, `/union/roles/${roleId}`);

        expect(await screen.findByText('No local fix. This console has no ship.')).toBeInTheDocument();
        expect(ambientTags(container)).toHaveLength(0);
        expect(container.querySelectorAll('.contact-plot__tag')).toHaveLength(0);
      });
    });

    it('mounts no console DRADIS for a held late joiner on the Press route', async () => {
      window.location.hash = '#/press';
      useSessionStore.getState().setIdentity({
        ...undocked, phase: 'active', pressEnabled: true, fleetPartitionRevision: 2, broadcastAudience: { vesselIds: [] },
      }, { ...player, role: 'player', assignedRoleId: null, seatId: null, activeConsoleRoleId: null });
      useSessionStore.getState().setMode('console');
      useSessionStore.getState().setLastRoute('/press');

      const { container } = render(<App />);

      expect(await screen.findByRole('button', { name: /press officer/i })).toBeDisabled();
      expect(container.querySelector('.ship-plot')).toHaveAttribute('data-aboard', 'false');
      expect(screen.queryByRole('button', { name: /zoom into dradis panel/i })).not.toBeInTheDocument();
    });
  });

  it('keeps the Press console aboard SNN while centering DRADIS on its docked host', async () => {
    window.location.hash = '#/press';
    useSessionStore.getState().setIdentity({
      ...session,
      shuttleDockings: [{
        shuttleId: 'snn-press-shuttle', shipId: 'dione', dockedAt: '2026-01-01T01:00:00.000Z',
      }],
    }, player);
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/press');

    const { container } = render(<App />);

    expect(await screen.findByRole('heading', { name: /snn.*system news network/i })).toBeInTheDocument();
    expect(screen.getByText(/shuttle location.*docked.*dione/i)).toBeInTheDocument();
    expect(container.querySelector('.contact-plot__origin')).toHaveTextContent('DIONE');
    expect(container.querySelectorAll('.contact-plot__tag')).not.toContain('SNN');
  });

  it.each([
    [8, 'AEGIS'],
    [11, 'AEGIS'],
    [12, 'DIONE'],
    [20, 'DIONE'],
  ] as const)(
    'rehydrates a legacy %i-player Press route with the roster-derived %s host projection',
    async (playerCount, hostName) => {
      window.location.hash = '#/press';
      const legacySession: GameSession = {
        ...session,
        playerCount,
        activeRoleIds: recommendedRoleIds(playerCount),
      };
      const pressPlayer: Player = {
        ...player,
        role: 'player',
        activeConsoleRoleId: 'press-officer',
      };
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
        version: 1,
        state: {
          session: legacySession,
          me: pressPlayer,
          gmInstance: null,
          mode: 'press',
          lastRoute: '/press',
        },
      }));

      await useSessionStore.persist.rehydrate();
      const { container } = render(<App />);

      expect(await screen.findByRole('heading', { name: /snn.*system news network/i }))
        .toBeInTheDocument();
      expect(screen.getByText(new RegExp(`shuttle location.*docked.*${hostName}`, 'i')))
        .toBeInTheDocument();
      expect(container.querySelector('.contact-plot__origin')).toHaveTextContent(hostName);
      expect(useSessionStore.getState().session?.shuttleDockings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            shuttleId: 'snn-press-shuttle',
            shipId: hostName.toLowerCase(),
          }),
        ]),
      );
    },
  );

  it('preserves a valid stored Press docking and visit history during composed rehydration', async () => {
    window.location.hash = '#/press';
    const storedDocking = {
      shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'TURN 3',
    } as const;
    const storedVisit = {
      id: 'snn-visit-3', shuttleId: 'snn-press-shuttle', shipId: 'aegis',
      action: 'docked' as const, occurredAt: 'TURN 3',
    };
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
      version: 1,
      state: {
        session: {
          ...session,
          playerCount: 20,
          activeRoleIds: recommendedRoleIds(20),
          shuttleDockings: [storedDocking],
          shuttleVisitLog: [storedVisit],
        },
        me: { ...player, role: 'player', activeConsoleRoleId: 'press-officer' },
        gmInstance: null,
        mode: 'press',
        lastRoute: '/press',
      },
    }));

    await useSessionStore.persist.rehydrate();
    const { container } = render(<App />);

    expect(await screen.findByRole('heading', { name: /snn.*system news network/i }))
      .toBeInTheDocument();
    expect(screen.getByText(/shuttle location.*docked.*aegis/i)).toBeInTheDocument();
    expect(container.querySelector('.contact-plot__origin')).toHaveTextContent('AEGIS');
    expect(useSessionStore.getState().session?.shuttleDockings).toEqual([storedDocking]);
    expect(useSessionStore.getState().session?.shuttleVisitLog).toEqual([storedVisit]);
  });

  it('rebases the named fleet contacts around the joined ship and returns to the AEGIS view', async () => {
    const user = userEvent.setup();
    vi.mocked(selectConsoleRole).mockImplementation(async (roleId: string) => {
      const me = useSessionStore.getState().me;
      if (me) useSessionStore.getState().setMe({ ...me, activeConsoleRoleId: roleId });
    });
    vi.mocked(releaseConsoleRole).mockImplementation(async () => {
      const me = useSessionStore.getState().me;
      if (me) useSessionStore.getState().setMe({ ...me, activeConsoleRoleId: null });
      useSessionStore.getState().setLastRoute('/console');
    });
    window.location.hash = '#/console';
    useSessionStore.getState().setIdentity(session, {
      ...player,
      role: 'player',
      assignedRoleId: 'quellon-captain',
      seatId: 'quellon-captain',
    });
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/console');

    const { container } = render(<App />);
    expect(await screen.findByRole('heading', { name: /stations and consoles/i })).toBeInTheDocument();

    const center = () => container.querySelector('.contact-plot__origin')?.textContent;
    const contacts = () => Array.from(container.querySelectorAll('.contact-plot__contact .contact-plot__tag'))
      .map((tag) => tag.firstElementChild?.textContent);
    const fleetCombatRanges = () => Array.from(
      container.querySelectorAll('.contact-plot__contact:not([data-ambient="true"]) .contact-plot__range'),
    )
      .map((range) => range.textContent);

    expect(center()).toBe('AEGIS');
    expect(contacts()).toEqual(expect.arrayContaining([
      'DIONE', 'ICEBREAKER', 'CAPYBARA', 'SHEPHERD', 'QUELLON', 'REFINERY 124',
    ]));
    expect(fleetCombatRanges()).toHaveLength(0);
    expect(contacts()).not.toContain('AEGIS');

    await user.click(screen.getByRole('link', { name: /view quellon station overview/i }));
    expect(await screen.findByRole('heading', { name: /quellon \/\/ station overview/i })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: /^captain/i }));
    expect(await screen.findByRole('heading', { name: 'Quellon' })).toBeInTheDocument();
    expect(center()).toBe('QUELLON');
    expect(contacts()).toContain('AEGIS');
    expect(contacts()).not.toContain('QUELLON');

    await user.click(screen.getByRole('button', { name: /settings/i }));
    await user.click(await screen.findByRole('button', { name: /release role/i }));
    expect(await screen.findByRole('heading', { name: /stations and consoles/i })).toBeInTheDocument();
    expect(center()).toBe('AEGIS');
  });

  it('returns to the launcher immediately while disconnect finishes in the background', async () => {
    const user = userEvent.setup();
    let finishDisconnect!: () => void;
    vi.mocked(disconnectFromSession).mockImplementation(() => {
      useSessionStore.getState().disconnect();
      return new Promise((resolve) => {
        finishDisconnect = () => resolve('applied');
      });
    });
    window.location.hash = '#/console';
    useSessionStore.getState().setSession(session);
    useSessionStore.getState().setMe(player);
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/console');
    render(<App />);

    await user.click(screen.getByRole('button', { name: /settings/i }));
    expect(screen.getByRole('dialog', { name: /session settings/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /disconnect/i }));
    expect(disconnectFromSession).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: /session settings/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /are you sure/i }));

    expect(
      await screen.findByRole('heading', { name: /Den of Wolves: New Eden/i }),
    ).toBeInTheDocument();
    expect(window.location.hash).toBe('#/');
    expect(useSessionStore.getState().session).toBeNull();
    expect(screen.queryByRole('button', { name: /^settings$/i })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /session settings/i })).not.toBeInTheDocument();

    await act(async () => finishDisconnect());
  });
});

// #666 review 10 B1 and S1: the held cycle briefing covers Settings and GM join. A facilitator
// device that has lost (or never had) GM access must be able to sign in from the held screen,
// and keyboard and screen-reader users must not reach the hidden console under the hold.
describe('App held cycle briefing', () => {
  const pausedAt = '2026-10-03T01:00:00.000Z';
  const held: GameSession = {
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'u1', currentTurn: 1,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    turnStartAnnouncement: { turn: 1, survivorPopulation: 242542 },
    turnPhase: { turn: 1, teamPhaseEndsAt: '2026-10-03T01:10:00.000Z', openAirspaceEndsAt: '2026-10-03T01:25:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
      timerPause: { reason: 'turn-interstitial', window: 'restricted', remainingMs: 600000, pausedAt } },
  } as GameSession;
  const facilitator: Player = { uid: 'u1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null,
    joinedAt: '2026-01-01T00:00:00.000Z' };
  const claim: GmInstance = { id: 'gm-1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'phone',
    claimedAt: '2026-01-01T00:00:00.000Z' } as GmInstance;
  const clearControl = () => screen.queryByRole('button', { name: 'Clear cycle briefing // resume clock' });

  beforeEach(() => {
    window.location.hash = '#/console';
    useSessionStore.getState().reset();
    localStorage.clear();
    localStorage.setItem(MOTION_SAFETY_STORAGE_KEY, JSON.stringify({ acknowledgedAt: Date.now(), choice: 'reduce' }));
    acknowledgeSessionWaiver(localStorage, Date.now());
    vi.mocked(subscribeSessionState).mockReset().mockReturnValue(vi.fn());
    vi.mocked(loginGmAccess).mockReset().mockImplementation(async () => {
      useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());
      return 'applied';
    });
    vi.mocked(logoutGmAccess).mockReset().mockImplementation(async () => {
      // The server deletes the claim and demotes the member; the device's recovery then drops its claim.
      const store = useSessionStore.getState();
      store.setGmInstance(null);
      store.setMe({ ...store.me!, role: 'player' });
      return 'applied';
    });
  });

  afterEach(() => { vi.useRealTimers(); });

  function live(session: GameSession, me: Player, gmInstance: GmInstance | null): void {
    const store = useSessionStore.getState();
    store.setIdentity(session, me);
    store.setGmInstance(gmInstance);
    store.setMode('console');
    store.setLastRoute('/console');
    store.setConnection('live');
    store.setSessionSnapshotFreshness('server');
  }

  // The routed console screen behind the hold is lazy. Inside this describe an earlier test has
  // usually loaded it already; a release-focus test run alone (-t) waits for it here, so the
  // focus assertions after release measure the release, not the first load (#530).
  async function routedScreenLoaded(): Promise<void> {
    await waitFor(() => expect(document.querySelector('main h1')).not.toBeNull(), { timeout: 10_000 });
  }

  async function signInFromHold(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    const hold = screen.getByRole('region', { name: 'Cycle briefing hold' });
    await user.click(within(hold).getByRole('button', { name: 'Facilitator GM access' }));
    await user.type(within(hold).getByLabelText('GM access password'), 'local-test-only');
    await user.click(within(hold).getByRole('button', { name: 'Authorize GM access' }));
  }

  it('lets a facilitator whose GM access expired under the hold sign in again and clear it', async () => {
    const user = userEvent.setup();
    live(held, facilitator, claim);
    useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());
    render(<App />);
    expect(clearControl()).toBeEnabled();

    // The seven-day window lapses while held: App logs GM access out.
    act(() => useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now() - GM_ACCESS_TIMEOUT_MS - 1));
    await waitFor(() => expect(logoutGmAccess).toHaveBeenCalled());
    await waitFor(() => expect(clearControl()).not.toBeInTheDocument());

    await signInFromHold(user);
    expect(loginGmAccess).toHaveBeenCalledWith('local-test-only');
    await waitFor(() => expect(clearControl()).toBeEnabled());
    expect(clearControl()).toHaveFocus();
  });

  // #666 N8: the typed password never sits in the page markup, and a refused one is cleared.
  // #666 N10: a device seated at a core station never gets the clear control (the station's player
  // plays it). Signing in to GM access there must not look like nothing happened.
  it('tells a seated device that signs in to GM access that it does not clear the briefing', async () => {
    const user = userEvent.setup();
    live(held, { ...facilitator, role: 'player', seatId: 'admiral', assignedRoleId: 'admiral' }, null);
    render(<App />);

    await signInFromHold(user);

    expect(loginGmAccess).toHaveBeenCalledWith('local-test-only');
    const hold = screen.getByRole('region', { name: 'Cycle briefing hold' });
    expect(clearControl()).not.toBeInTheDocument();
    expect(await within(hold).findByText(
      'GM access authorized. This device holds a station, so it cannot clear the briefing: clear it from a facilitator device.',
    )).toBeVisible();
    expect(within(hold).queryByLabelText('GM access password')).not.toBeInTheDocument();
  });

  // #666 N10 follow-on: the sign-in form the reader was in is replaced by that line, so focus
  // moves to the line instead of falling to the page body.
  it('moves focus to the seated device\'s GM access line when it replaces the sign-in form', async () => {
    const user = userEvent.setup();
    live(held, { ...facilitator, role: 'player', seatId: 'admiral', assignedRoleId: 'admiral' }, null);
    render(<App />);

    await signInFromHold(user);

    const hold = screen.getByRole('region', { name: 'Cycle briefing hold' });
    const line = await within(hold).findByText(/^GM access authorized\./);
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(line.contains(document.activeElement) || document.activeElement === line).toBe(true);
  });

  it('keeps the hold password out of the markup and clears it when the sign-in is refused', async () => {
    const user = userEvent.setup();
    vi.mocked(loginGmAccess).mockRejectedValue(Object.assign(new Error('refused'), { code: 'functions/permission-denied' }));
    live(held, { ...facilitator, role: 'player' }, null);
    render(<App />);
    const hold = screen.getByRole('region', { name: 'Cycle briefing hold' });
    await user.click(within(hold).getByRole('button', { name: 'Facilitator GM access' }));
    const password = within(hold).getByLabelText('GM access password') as HTMLInputElement;
    await user.type(password, 'local-test-only');
    expect(password.value).toBe('local-test-only');
    expect(password.getAttribute('value') ?? '').toBe('');

    await user.click(within(hold).getByRole('button', { name: 'Authorize GM access' }));
    await within(hold).findByRole('alert');
    expect(password.value).toBe('');
    expect(password.getAttribute('value') ?? '').toBe('');
    expect(within(hold).getByRole('button', { name: 'Authorize GM access' })).toBeDisabled();
  });

  it('lets a facilitator who joined before signing in to GM access sign in from the hold', async () => {
    const user = userEvent.setup();
    live(held, { ...facilitator, role: 'player' }, null);
    render(<App />);
    expect(clearControl()).not.toBeInTheDocument();

    await signInFromHold(user);
    await waitFor(() => expect(clearControl()).toBeEnabled());
  });

  it('keeps the hidden console and header out of keyboard and screen-reader reach while held', async () => {
    live(held, { ...facilitator, role: 'player' }, null);
    const { container } = render(<App />);
    const header = container.querySelector('.app-header');
    const content = container.querySelector('.screen-fade');
    expect(header).toHaveAttribute('inert');
    expect(content).toHaveAttribute('inert');
    const hold = screen.getByRole('region', { name: 'Cycle briefing hold' });
    expect(hold.closest('[inert]')).toBeNull();
    expect(hold.contains(document.activeElement)).toBe(true);

    const resumed = { ...held.turnPhase! };
    delete resumed.timerPause;
    act(() => useSessionStore.getState().setSession({ ...held, turnPhase: resumed }));
    expect(header).not.toHaveAttribute('inert');
    expect(content).not.toHaveAttribute('inert');
  });

  // #666 S4, N6 and N7 (review 10 re-review).
  function released(): GameSession {
    const turnPhase = { ...held.turnPhase! };
    delete turnPhase.timerPause;
    return { ...held, turnPhase };
  }

  it('moves focus from a dialog left open in the console into a new hold, and leaves Tab to the hold', async () => {
    const user = userEvent.setup();
    live(released(), { ...facilitator, role: 'player' }, null);
    render(<App />);
    await user.click(screen.getByRole('button', { name: /settings/i }));
    const settings = screen.getByRole('dialog', { name: /session settings/i });
    expect(settings.contains(document.activeElement)).toBe(true);

    act(() => useSessionStore.getState().setSession(held));
    const hold = screen.getByRole('region', { name: 'Cycle briefing hold' });
    expect(settings.closest('[inert]')).not.toBeNull();
    await waitFor(() => expect(hold.contains(document.activeElement)).toBe(true));
    // The invisible Settings dialog no longer swallows Tab.
    expect(fireEvent.keyDown(document.activeElement!, { key: 'Tab' })).toBe(true);
    expect(hold.contains(document.activeElement)).toBe(true);
  });

  it('keeps a corner notice raised under the hold out of keyboard reach until release', () => {
    live(held, { ...facilitator, role: 'player' }, null);
    render(<App />);
    act(() => useSessionStore.getState().setCommunicationError({ code: 'WCI-PERMISSION-DENIED', message: 'Refused.' }));
    const region = document.body.querySelector(':scope > .cic-notice-region');
    expect(region).not.toBeNull();
    expect(region).toHaveAttribute('inert');

    act(() => useSessionStore.getState().setSession(released()));
    expect(region).not.toHaveAttribute('inert');
  });

  it('returns focus to the hold when the code of conduct closes over it', async () => {
    vi.useFakeTimers();
    localStorage.removeItem(SESSION_WAIVER_STORAGE_KEY);
    live(held, { ...facilitator, role: 'player' }, null);
    render(<App />);
    const waiver = screen.getByRole('dialog', { name: /code of conduct/i });
    for (const checkbox of within(waiver).getAllByRole('checkbox')) fireEvent.click(checkbox);
    act(() => vi.advanceTimersByTime(10_000));
    const acknowledge = within(waiver).getByRole('button', { name: 'Acknowledge regulations and continue' });
    act(() => acknowledge.focus());
    fireEvent.click(acknowledge);
    expect(screen.queryByRole('dialog', { name: /code of conduct/i })).not.toBeInTheDocument();
    await act(async () => { await Promise.resolve(); });

    const hold = screen.getByRole('region', { name: 'Cycle briefing hold' });
    expect(hold.contains(document.activeElement)).toBe(true);
  });

  // #666 n8 (N7 in WebKit): WebKit does not focus a clicked checkbox or button, so focus drops to
  // the page body while the code of conduct is still open over the hold. The hold must still take
  // focus once the code of conduct closes.
  it('returns focus to the hold when the code of conduct closes after focus fell to the page body', async () => {
    vi.useFakeTimers();
    localStorage.removeItem(SESSION_WAIVER_STORAGE_KEY);
    live(held, { ...facilitator, role: 'player' }, null);
    render(<App />);
    const waiver = screen.getByRole('dialog', { name: /code of conduct/i });
    const dropToBody = () => act(() => { (document.activeElement as HTMLElement | null)?.blur(); });
    for (const checkbox of within(waiver).getAllByRole('checkbox')) {
      dropToBody();
      fireEvent.click(checkbox);
      await act(async () => { await Promise.resolve(); });
    }
    act(() => vi.advanceTimersByTime(10_000));
    await act(async () => { await Promise.resolve(); });
    dropToBody();
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(within(waiver).getByRole('button', { name: 'Acknowledge regulations and continue' }));
    expect(screen.queryByRole('dialog', { name: /code of conduct/i })).not.toBeInTheDocument();
    await act(async () => { await Promise.resolve(); });

    const hold = screen.getByRole('region', { name: 'Cycle briefing hold' });
    expect(hold.contains(document.activeElement)).toBe(true);
  });

  it('returns focus to the console after release instead of leaving it on the page body', async () => {
    live(held, { ...facilitator, role: 'player' }, null);
    render(<App />);
    await routedScreenLoaded();
    const hold = screen.getByRole('region', { name: 'Cycle briefing hold' });
    expect(hold.contains(document.activeElement)).toBe(true);

    act(() => useSessionStore.getState().setSession(released()));
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(document.activeElement?.closest('[inert]')).toBeNull();
    expect(document.activeElement?.closest('main')).not.toBeNull();
    // The routed screen's heading is the landmark, not the whole main region.
    expect(document.activeElement?.matches('h1, h2')).toBe(true);
  });

  // #666 N13: the routed screen's first heading can sit far below the fold on a phone (the
  // station chooser under the fleet panel). Focus after release goes to a heading the reader can see.
  it('returns focus after release to a console heading on screen rather than one below the fold', async () => {
    live(held, { ...facilitator, role: 'player' }, null);
    render(<App />);
    await routedScreenLoaded();
    const headings = [...document.querySelectorAll<HTMLElement>('main h1, main h2')];
    expect(headings.length).toBeGreaterThan(1);
    const [belowFold, ...rest] = headings;
    const onScreen = rest[0]!;
    const rect = (top: number) => ({ x: 16, y: top, top, left: 16, right: 304, bottom: top + 40, width: 288, height: 40,
      toJSON: () => ({}) }) as DOMRect;
    const original = Element.prototype.getBoundingClientRect;
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this === belowFold) return rect(window.innerHeight + 200);
      if (this === onScreen) return rect(120);
      return original.call(this);
    });
    try {
      act(() => useSessionStore.getState().setSession(released()));
      await waitFor(() => expect(document.activeElement).not.toBe(document.body));
      expect(document.activeElement).toBe(onScreen);
    } finally { spy.mockRestore(); }
  });

  // #666 N13, live: the heading is on screen at release, then the fleet workspace mounts above the
  // routed screen and pushes it below the fold. The focused heading must be brought back into view.
  it('brings the focused console heading back into view when content above it pushes it off screen', async () => {
    const resizeCallbacks: ResizeObserverCallback[] = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: ResizeObserverCallback) { resizeCallbacks.push(callback); }
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const scrolled: Element[] = [];
    const hadScrollIntoView = 'scrollIntoView' in Element.prototype;
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
    let top = 120;
    const original = Element.prototype.getBoundingClientRect;
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.matches('main h1')) return { x: 16, y: top, top, left: 16, right: 304, bottom: top + 40, width: 288, height: 40,
        toJSON: () => ({}) } as DOMRect;
      return original.call(this);
    });
    try {
      live(held, { ...facilitator, role: 'player' }, null);
      render(<App />);
      await routedScreenLoaded();
      act(() => useSessionStore.getState().setSession(released()));
      await waitFor(() => expect(document.activeElement?.matches('main h1')).toBe(true));
      const heading = document.activeElement!;
      expect(scrolled).toEqual([]);

      top = window.innerHeight + 200;
      act(() => { for (const callback of [...resizeCallbacks]) callback([], {} as ResizeObserver); });
      expect(scrolled).toContain(heading);
    } finally {
      spy.mockRestore();
      vi.unstubAllGlobals();
      if (hadScrollIntoView) Element.prototype.scrollIntoView = originalScrollIntoView;
      else delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  // #666 mn6, live: a connection blip right after release unmounts the roughly 700px fleet panel
  // above the routed screen and mounts it again, sometimes twice. The page body is pinned at 100%
  // height, so its ResizeObserver never fires for this; only the DOM changes. The focused heading is
  // brought back into view after each change, in either direction, until the reader acts.
  it('keeps the focused console heading in view while the fleet panel above it unmounts and remounts after release', async () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const scrolled: Element[] = [];
    const hadScrollIntoView = 'scrollIntoView' in Element.prototype;
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    let top = 120;
    const centred = 300;
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); top = centred; };
    const original = Element.prototype.getBoundingClientRect;
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.matches('main h1')) return { x: 16, y: top, top, left: 16, right: 304, bottom: top + 40, width: 288, height: 40,
        toJSON: () => ({}) } as DOMRect;
      return original.call(this);
    });
    const panelHeight = 700;
    const panel = document.createElement('section');
    panel.setAttribute('aria-label', 'The whole fleet');
    const flush = () => act(async () => { await Promise.resolve(); });
    try {
      live(held, { ...facilitator, role: 'player' }, null);
      render(<App />);
      await routedScreenLoaded();
      const main = document.querySelector('main')!;
      act(() => useSessionStore.getState().setSession(released()));
      await waitFor(() => expect(document.activeElement?.matches('main h1')).toBe(true));
      const heading = document.activeElement!;
      expect(scrolled).toEqual([]);

      // The panel mounts above the routed screen and pushes the heading below the fold.
      top += panelHeight; main.before(panel); await flush();
      expect(scrolled).toEqual([heading]);
      expect(document.activeElement).toBe(heading);

      // The blip unmounts it again: the heading jumps above the top of the scrolled page.
      top -= panelHeight; panel.remove(); await flush();
      expect(scrolled).toEqual([heading, heading]);

      // And it mounts once more.
      top += panelHeight; main.before(panel); await flush();
      expect(scrolled).toEqual([heading, heading, heading]);

      // Once the reader acts, the page is theirs: a later remount does not move it.
      fireEvent.keyDown(heading, { key: 'ArrowDown' });
      top -= panelHeight; panel.remove(); await flush();
      top += panelHeight; main.before(panel); await flush();
      expect(scrolled).toHaveLength(3);
    } finally {
      panel.remove();
      spy.mockRestore();
      vi.unstubAllGlobals();
      if (hadScrollIntoView) Element.prototype.scrollIntoView = originalScrollIntoView;
      else delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  // #666 n14: find-in-page, a screen reader or a scrollbar drag can scroll the page with no
  // pointer, key, wheel or touch event. While the follow runs, such a scroll is the reader's: the
  // page stays where they put it, even when later DOM changes or the fleet panel's remount follow.
  it('keeps a scroll the reader made without an input event while the release follow runs', async () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const scrolled: Element[] = [];
    const hadScrollIntoView = 'scrollIntoView' in Element.prototype;
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    const originalScrollY = Object.getOwnPropertyDescriptor(window, 'scrollY');
    let pageY = 0;
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => pageY });
    // The heading's place in the document; its box on screen is that place less the page scroll.
    let headingInDocument = 120;
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); pageY = headingInDocument - 300; };
    const original = Element.prototype.getBoundingClientRect;
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = headingInDocument - pageY;
      if (this.matches('main h1')) return { x: 16, y: top, top, left: 16, right: 304, bottom: top + 40, width: 288, height: 40,
        toJSON: () => ({}) } as DOMRect;
      return original.call(this);
    });
    const panel = document.createElement('section');
    const unrelated = document.createElement('span');
    const flush = () => act(async () => { await Promise.resolve(); });
    try {
      live(held, { ...facilitator, role: 'player' }, null);
      render(<App />);
      await routedScreenLoaded();
      const main = document.querySelector('main')!;
      act(() => useSessionStore.getState().setSession(released()));
      await waitFor(() => expect(document.activeElement?.matches('main h1')).toBe(true));
      const heading = document.activeElement!;
      expect(scrolled).toEqual([]);

      // Find-in-page moves the page 500px down with no input event; the heading leaves the top.
      pageY += 500; act(() => { window.dispatchEvent(new Event('scroll')); });
      // Unrelated DOM churn (the ticker) and then the fleet panel's remount must not pull it back.
      document.body.append(unrelated); await flush();
      headingInDocument += 700; main.before(panel); await flush();
      expect(scrolled).toEqual([]);
      expect(pageY).toBe(500);
      expect(document.activeElement).toBe(heading);
    } finally {
      panel.remove();
      unrelated.remove();
      spy.mockRestore();
      vi.unstubAllGlobals();
      if (originalScrollY) Object.defineProperty(window, 'scrollY', originalScrollY);
      else Reflect.deleteProperty(window, 'scrollY');
      if (hadScrollIntoView) Element.prototype.scrollIntoView = originalScrollIntoView;
      else delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });
});
