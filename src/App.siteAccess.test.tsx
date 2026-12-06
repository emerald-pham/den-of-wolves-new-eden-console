import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, GmInstance, Player, WolfAttackMemberView } from '@/types/game';
import { acknowledgeSessionWaiver } from '@/lib/sessionWaiver';
import { MOTION_SAFETY_STORAGE_KEY } from '@/lib/motionSafety';
import { recordSiteUnlock, SITE_ACCESS_FORCE_STORAGE_KEY } from '@/lib/siteAccess';
import siteAccessFixture from '@/test/siteAccessFixture.json';

vi.mock('@/lib/sessionService', () => ({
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
  logoutGmAccess: vi.fn().mockResolvedValue('applied'),
  popShipConfetti: vi.fn(),
  reconcileGmAuthority: vi.fn().mockResolvedValue(undefined),
  refreshPresence: vi.fn().mockResolvedValue(undefined),
  refreshCommissarPurgeAuthority: vi.fn().mockResolvedValue(null),
  requireStationReselectionForCurrentSession: vi.fn(() => false),
  releaseConsoleRole: vi.fn().mockResolvedValue(undefined),
  releaseGmInstance: vi.fn(),
  selectConsoleRole: vi.fn().mockResolvedValue(undefined),
  setGmControlsLocked: vi.fn(),
  triggerDradisContact: vi.fn(),
}));

vi.mock('@/lib/firestore', () => ({
  subscribeCrisisReport: vi.fn(() => vi.fn()),
  subscribeGmActionAuditDetails: vi.fn(() => vi.fn()),
  sessionSnapshotAuthorityFor: vi.fn(() => ({ hasServerSessionAuthority: false })),
  subscribeConnectedPlayers: vi.fn(() => vi.fn()),
  subscribeSessionState: vi.fn(() => vi.fn()),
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

const { connectAutomatically, disconnectFromSession, loginGmAccess } = await import('@/lib/sessionService');

// The shared test-only password is "wolf pack 7". jsdom runs on localhost, so
// the local force-on switch turns the gate on with its hash.
const TEST_PASSWORD_HASH = siteAccessFixture.passwordHash;
const stamp = '2026-01-01T00:00:00.000Z';
const session: GameSession = {
  id: 's1', name: 'Table one', joinCode: '482193', phase: 'lobby', ownerUid: 'u1',
  createdAt: stamp, updatedAt: stamp,
};
const player: Player = {
  uid: 'u1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null, joinedAt: stamp,
};

function expectOnlyTheGate(): void {
  expect(screen.getByLabelText('Site password')).toBeInTheDocument();
  expect(screen.getByText('Ask your facilitator for the site password.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /create a session/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /settings/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: /role select/i })).not.toBeInTheDocument();
  expect(screen.queryByText('Nothing here yet.')).not.toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryAllByRole('link')).toEqual([]);
}

beforeEach(() => {
  window.location.hash = '#/';
  useSessionStore.getState().reset();
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(SITE_ACCESS_FORCE_STORAGE_KEY, TEST_PASSWORD_HASH);
  localStorage.setItem(MOTION_SAFETY_STORAGE_KEY, JSON.stringify({ acknowledgedAt: Date.now(), choice: 'reduce' }));
  acknowledgeSessionWaiver(localStorage, Date.now());
  vi.mocked(connectAutomatically).mockClear();
  vi.mocked(loginGmAccess).mockClear();
  vi.mocked(disconnectFromSession).mockImplementation(async () => {
    useSessionStore.getState().disconnect();
    return 'applied';
  });
});

describe('App site access', () => {
  it('shows only the gate on every route and deep link while the site is locked', () => {
    for (const hash of ['#/', '#/roles', '#/console', '#/gm', '#/brief', '#/ships/aegis/roles/admiral', '#/no-such-route']) {
      window.location.hash = hash;
      if (hash !== '#/') {
        useSessionStore.getState().setIdentity(session, player);
        useSessionStore.getState().setMode('console');
      }
      const { unmount } = render(<App />);
      expectOnlyTheGate();
      unmount();
      useSessionStore.getState().reset();
    }
    expect(connectAutomatically).not.toHaveBeenCalled();
  });

  it('continues to the requested deep link after the site unlock', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/no-such-route';
    render(<App />);

    await user.type(screen.getByLabelText('Site password'), ' Wolf Pack 7 ');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));

    expect(await screen.findByText('Nothing here yet.')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/no-such-route');
    expect(screen.queryByLabelText('Site password')).not.toBeInTheDocument();
  });

  it('keeps the site unlock across a reload', async () => {
    const user = userEvent.setup();
    const first = render(<App />);
    await user.type(screen.getByLabelText('Site password'), 'wolf pack 7{Enter}');
    expect(await screen.findByRole('button', { name: /create a session/i })).toBeInTheDocument();
    first.unmount();

    render(<App />);
    expect(screen.getByRole('button', { name: /create a session/i })).toBeInTheDocument();
    expect(screen.queryByLabelText('Site password')).not.toBeInTheDocument();
  });

  it('does not lock the site again after a Disconnect', async () => {
    const user = userEvent.setup();
    recordSiteUnlock(localStorage, TEST_PASSWORD_HASH);
    window.location.hash = '#/console';
    useSessionStore.getState().setIdentity(session, player);
    useSessionStore.getState().setMode('console');
    useSessionStore.getState().setLastRoute('/console');
    const first = render(<App />);

    await user.click(screen.getByRole('button', { name: /settings/i }));
    await user.click(screen.getByRole('button', { name: /disconnect/i }));
    await user.click(screen.getByRole('button', { name: /are you sure/i }));
    expect(await screen.findByRole('button', { name: /create a session/i })).toBeInTheDocument();
    expect(screen.queryByLabelText('Site password')).not.toBeInTheDocument();
    first.unmount();

    render(<App />);
    expect(screen.getByRole('button', { name: /create a session/i })).toBeInTheDocument();
    expect(screen.queryByLabelText('Site password')).not.toBeInTheDocument();
  });

  it('does not accept the GM access password as the site password', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/gm';
    render(<App />);

    await user.type(screen.getByLabelText('Site password'), 'synthetic gm access password{Enter}');

    expect(screen.getByRole('alert')).toHaveTextContent('Incorrect site password');
    expectOnlyTheGate();
    expect(loginGmAccess).not.toHaveBeenCalled();
  });
});
