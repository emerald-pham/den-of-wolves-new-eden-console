import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useSessionStore } from '@/store/useSessionStore';
import { recommendedRoleIds } from '@/data/rolePresets';
import { createSession } from '@/lib/sessionService';
import SessionMode from './SessionMode';
import type * as FirestoreModule from '@/lib/firestore';

vi.mock('firebase/functions', () => ({
  httpsCallable: vi.fn(),
}));
vi.mock('@/lib/firebase', () => ({
  auth: () => ({ currentUser: { uid: 'u1' } }),
  functions: vi.fn(() => ({ kind: 'functions' })),
}));
vi.mock('@/lib/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof FirestoreModule>()),
  subscribeShipConfetti: vi.fn(() => vi.fn()),
}));
const { httpsCallable } = await import('firebase/functions');

function callableReturning(value: unknown) {
  return Object.assign(vi.fn().mockResolvedValue(value), { stream: vi.fn() });
}

function GmJoinRoute() {
  const location = useLocation();
  const intent = (location.state as { intent?: string } | null)?.intent ?? 'none';
  return <p>GM join route // {intent}</p>;
}

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(
    {
      id: 's1', name: 'Table one', joinCode: '4821', phase: 'lobby', ownerUid: 'u1',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      uid: 'u1', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null,
      joinedAt: '2026-01-01T00:00:00.000Z',
    },
  );
  useSessionStore.getState().setGmInstance({
    id: 'local-1', sessionId: 's1', uid: 'u1', name: 'Bridge laptop',
    deviceLabel: 'macOS / Chrome', claimedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setMode('console');
});

it('keeps the first station catalog free of a role-selection back step', () => {
  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes>
        <Route path="/console" element={<SessionMode mode="console" />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: /stations and consoles/i })).toBeVisible();
  expect(screen.queryByRole('link', { name: /back to roles/i })).not.toBeInTheDocument();
});

it('opens the station catalog as the first route without a separate mode choice', () => {
  useSessionStore.getState().setMode(null);
  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes>
        <Route path="/roles" element={<p>GM join route</p>} />
        <Route path="/console" element={<SessionMode mode="console" />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: /stations and consoles/i })).toBeVisible();
  expect(screen.queryByText('GM join route')).not.toBeInTheDocument();
});

it('keeps the GM join route hidden from an ordinary player without GM authentication', () => {
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, role: 'player' });
  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.queryByRole('link', { name: 'GM join' })).not.toBeInTheDocument();
});

it('exposes a separate GM join route to an authenticated player', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, role: 'player' });
  useSessionStore.getState().setGmAccessAuthenticatedAt(Date.now());
  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes>
        <Route path="/console" element={<SessionMode mode="console" />} />
        <Route path="/roles" element={<GmJoinRoute />} />
      </Routes>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('link', { name: 'GM join' }));
  expect(screen.getByText('GM join route // gm-join')).toBeVisible();
});

it('keeps the current private assignment on the station catalog without exposing its text', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, role: 'player', assignedRoleId: 'admiral',
  });
  useSessionStore.getState().setRoleBrief({
    assignmentUid: 'u1', roleId: 'admiral', roleName: 'Admiral', vesselName: 'AEGIS',
    text: 'Coordinate the fleet.', commonRules: 'Keep this brief private.',
    ownedCraftIds: ['fighter-wing-alpha'], setupRevision: 1,
  });

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes>
        <Route path="/console" element={<SessionMode mode="console" />} />
        <Route path="/brief" element={<p>Private brief route</p>} />
      </Routes>
    </MemoryRouter>,
  );

  const assignment = screen.getByRole('region', { name: 'Your private casting assignment' });
  expect(within(assignment).getByRole('heading', { name: 'Admiral' })).toBeVisible();
  expect(assignment).toHaveTextContent('Ship // AEGIS');
  expect(assignment).not.toHaveTextContent('Coordinate the fleet.');
  expect(assignment).not.toHaveTextContent('Keep this brief private.');
  await user.click(within(assignment).getByRole('link', { name: 'Open private brief' }));
  expect(screen.getByText('Private brief route')).toBeVisible();
});

it('does not show a private assignment card for an unassigned or mismatched projection', () => {
  const me = useSessionStore.getState().me!;
  useSessionStore.getState().setMe({ ...me, role: 'player', assignedRoleId: 'admiral' });
  useSessionStore.getState().setRoleBrief({
    assignmentUid: 'u1', roleId: 'wing-commander', roleName: 'Wing Commander',
    vesselName: 'AEGIS', text: 'Private mission orders.', commonRules: 'Private rules.',
    ownedCraftIds: ['fighter-wing-alpha'], setupRevision: 1,
  });

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.queryByRole('region', { name: 'Your private casting assignment' }))
    .not.toBeInTheDocument();
  expect(screen.queryByText('Private mission orders.')).not.toBeInTheDocument();
});

it('withholds a stale same-role assignment projected for another player', () => {
  const me = useSessionStore.getState().me!;
  useSessionStore.getState().setMe({ ...me, role: 'player', assignedRoleId: 'admiral' });
  useSessionStore.getState().setRoleBrief({
    assignmentUid: 'u2', roleId: 'admiral', roleName: 'Stale Admiral',
    vesselName: 'AEGIS', text: 'Orders for another player.', commonRules: 'Private rules.',
    ownedCraftIds: ['fighter-wing-alpha'], setupRevision: 1,
  });

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.queryByRole('region', { name: 'Your private casting assignment' }))
    .not.toBeInTheDocument();
  expect(screen.queryByText('Stale Admiral')).not.toBeInTheDocument();
  expect(screen.queryByText('Orders for another player.')).not.toBeInTheDocument();
});

it('withholds an assignment when the cached member identity belongs to another session', () => {
  const me = useSessionStore.getState().me!;
  useSessionStore.getState().setMe({
    ...me, sessionId: 's2', role: 'player', assignedRoleId: 'admiral',
  });
  useSessionStore.getState().setRoleBrief({
    assignmentUid: 'u1', roleId: 'admiral', roleName: 'Stale-session Admiral',
    vesselName: 'AEGIS', text: 'Orders from a previous session.', commonRules: 'Private rules.',
    ownedCraftIds: ['fighter-wing-alpha'], setupRevision: 1,
  });

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.queryByRole('region', { name: 'Your private casting assignment' }))
    .not.toBeInTheDocument();
  expect(screen.queryByText('Stale-session Admiral')).not.toBeInTheDocument();
  expect(screen.queryByText('Orders from a previous session.')).not.toBeInTheDocument();
});

it('shows candidate discoveries to fresh members of the current group on the role roster', () => {
  const candidateView = {
    groupId: 'fleet-1', revision: 4,
    candidateReveals: [{ code: 'O' as const, title: 'Deep Nebula' }],
  };
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    phase: 'active', currentGroupCandidateReveals: candidateView,
  });
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, role: 'player', fleetGroupId: 'fleet-1',
  });
  useSessionStore.getState().setSessionSnapshotFreshness('server');

  const renderRoster = () => render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );
  const current = renderRoster();
  const panel = screen.getByRole('region', { name: 'Candidate discoveries' });
  expect(within(panel).getByText('O', { exact: true })).toBeInTheDocument();
  expect(within(panel).getByText('Deep Nebula', { exact: true })).toBeInTheDocument();
  current.unmount();

  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    currentGroupCandidateReveals: { ...candidateView, groupId: 'fleet-2' },
  });
  const wrongGroup = renderRoster();
  expect(screen.queryByRole('region', { name: 'Candidate discoveries' })).not.toBeInTheDocument();
  wrongGroup.unmount();

  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, currentGroupCandidateReveals: candidateView,
  });
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  renderRoster();
  expect(screen.queryByRole('region', { name: 'Candidate discoveries' })).not.toBeInTheDocument();
});

it('shows distinct private-safe candidate guidance and plan encouragement on the member roster', () => {
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    phase: 'active',
    currentTurn: 6,
    currentGroupCandidateReveals: {
      groupId: 'fleet-1', revision: 5,
      candidateReveals: [
        { code: 'N', title: 'Ancient Jump Ring' },
        { code: 'O', title: 'Deep Nebula' },
        { code: 'P', title: 'Ancient Space Station' },
      ],
    },
  });
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, role: 'player', fleetGroupId: 'fleet-1',
  });
  useSessionStore.getState().setSessionSnapshotFreshness('server');

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  const preparation = screen.getByRole('region', { name: 'Candidate preparation requirements' });
  expect(within(preparation).getByText(/N \/\/ Ancient Jump Ring/)).toBeInTheDocument();
  expect(within(preparation).getByText(/10 materials.*Engineering Shuttle.*five different.*four crosses.*5 Strytium per ship/i))
    .toBeInTheDocument();
  expect(within(preparation).getByText(/O \/\/ Deep Nebula/)).toBeInTheDocument();
  expect(within(preparation).getByText(/in-range scout missions.*long jump.*exact scouting total.*private/i))
    .toBeInTheDocument();
  expect(within(preparation).getByText(/P \/\/ Ancient Space Station/)).toBeInTheDocument();
  expect(within(preparation).getByText(/combat.*18.*Reactor/i)).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Cycle 6 plan encouragement' }))
    .toHaveTextContent(/Cycle 6.*agree a New Eden plan.*identify who acts next/i);
  expect(preparation).not.toHaveTextContent(/6798|0408|4888|scout bonus|Wolf count|Wolf location/i);
  expect(screen.getByRole('region', { name: 'Cycle 6 plan encouragement' }))
    .not.toHaveTextContent(/plan exists|no plan recorded|checked at/i);
});

it('keeps cycle-six encouragement generic when another group owns the revealed candidates', () => {
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    phase: 'active',
    currentTurn: 6,
    currentGroupCandidateReveals: {
      groupId: 'fleet-2', revision: 5,
      candidateReveals: [{ code: 'N', title: 'Ancient Jump Ring' }],
    },
  });
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, role: 'player', fleetGroupId: 'fleet-1',
  });
  useSessionStore.getState().setSessionSnapshotFreshness('server');

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('region', { name: 'Cycle 6 plan encouragement' })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Candidate discoveries' })).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Candidate preparation requirements' })).not.toBeInTheDocument();
  expect(screen.queryByText('Ancient Jump Ring')).not.toBeInTheDocument();
});

it.each([
  ['facilitator', 'gm', 'server'],
  ['member on a cached snapshot', 'player', 'cache'],
] as const)('shows no Cycle 6 plan or preparation help to a %s on the roster', (_label, role, freshness) => {
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    phase: 'active',
    currentTurn: 6,
    currentGroupCandidateReveals: {
      groupId: 'fleet-1', revision: 5,
      candidateReveals: [{ code: 'O', title: 'Deep Nebula' }],
    },
  });
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, role, fleetGroupId: 'fleet-1',
  });
  useSessionStore.getState().setSessionSnapshotFreshness(freshness);

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.queryByRole('region', { name: 'Cycle 6 plan encouragement' })).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Candidate discoveries' })).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Candidate preparation requirements' })).not.toBeInTheDocument();
  expect(screen.queryByText(/agree a New Eden plan/i)).not.toBeInTheDocument();
});

it('identifies the unaffiliated SNN press shuttle', () => {
  useSessionStore.getState().setMode('press');
  render(
    <MemoryRouter initialEntries={['/press']}>
      <Routes>
        <Route path="/press" element={<SessionMode mode="press" />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: /snn.*system news network/i }))
    .toBeInTheDocument();
  expect(screen.getByText(/unaffiliated independent press shuttle/i)).toBeInTheDocument();
  expect(screen.getByRole('region', { name: /shuttle systems/i })).toHaveTextContent(
    /docked.*dione/i,
  );
  expect(screen.getByRole('link', { name: /leave shuttle/i }))
    .toHaveAttribute('href', '/console');
  expect(document.querySelector('.ship-console.shuttle-console')).toBeInTheDocument();
});

it('returns from the Press shuttle to the station catalog and restores console mode', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setMode('press');
  render(
    <MemoryRouter initialEntries={['/press']}>
      <Routes>
        <Route path="/press" element={<SessionMode mode="press" />} />
        <Route path="/console" element={<SessionMode mode="console" />} />
      </Routes>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('link', { name: /leave shuttle/i }));

  expect(screen.getByRole('heading', { name: /stations and consoles/i })).toBeVisible();
  expect(useSessionStore.getState().mode).toBe('console');
});

it('shows and filters an admitted Voyage 33-0 without offering a role route', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    admittedVesselIds: ['voyage-33-0'],
    voyage33Admission: {
      type: 'voyage-admission', sessionId: 's1', id: 'voyage-33-0', status: 'admitted',
      crisisId: 'approach-1', crisisRevision: 2, population: 40_000, unrest: 0, hostShipId: null,
      commitments: { requiresHostDocking: true, hostProvidesResources: true, maintenanceSteps: [1, 2, 3, 4], maxConsoleCharges: 1 },
    },
  });
  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  const card = screen.getByRole('article', { name: 'Voyage 33-0' });
  expect(card).toHaveTextContent(/40,000 survivors.*unrest 0/i);
  expect(card).toHaveTextContent(/host docking required.*maintenance steps 1–4/i);
  expect(card).toHaveTextContent(/host assignment pending/i);
  expect(within(card).queryByRole('link')).not.toBeInTheDocument();
  const filter = screen.getByRole('searchbox', { name: 'Filter consoles' });
  await user.type(filter, 'AEGIS');
  expect(screen.queryByRole('article', { name: 'Voyage 33-0' })).not.toBeInTheDocument();
  await user.clear(filter);
  await user.type(filter, 'Voyage');
  expect(screen.getByRole('article', { name: 'Voyage 33-0' })).toBeInTheDocument();
  expect(screen.queryByRole('article', { name: 'AEGIS' })).not.toBeInTheDocument();
});

it('offers Press Officer and the GM Console from the station catalog', async () => {
  const user = userEvent.setup();
  const pressView = render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes>
        <Route path="/console" element={<SessionMode mode="console" />} />
        <Route path="/press" element={<p>SNN console</p>} />
        <Route path="/gm" element={<p>GM console</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: /stations and consoles/i })).toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: /press officer/i }));
  expect(screen.getByText('SNN console')).toBeInTheDocument();
  expect(useSessionStore.getState().mode).toBe('console');
  pressView.unmount();

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes>
        <Route path="/console" element={<SessionMode mode="console" />} />
        <Route path="/gm" element={<p>GM console</p>} />
      </Routes>
    </MemoryRouter>,
  );
  await user.click(screen.getByRole('link', { name: /gm console/i }));
  expect(screen.getByText('GM console')).toBeInTheDocument();
});

it('offers only the current facilitator-assigned replacement workspace', () => {
  const me = useSessionStore.getState().me!;
  useSessionStore.getState().setMe({
    ...me,
    role: 'player',
    replacementRoleId: 'doctor',
    activeConsoleRoleId: null,
  });

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('link', { name: 'Doctor' }))
    .toHaveAttribute('href', '/replacement/doctor');
  expect(screen.getByRole('link', { name: 'Doctor' })).toHaveTextContent('ASSIGNED TO YOU');
  expect(screen.queryByRole('link', { name: 'Wolf Commander' })).not.toBeInTheDocument();
});

it('withholds the replacement workspace card when core-console authority is stale', () => {
  const me = useSessionStore.getState().me!;
  useSessionStore.getState().setMe({
    ...me,
    role: 'player',
    replacementRoleId: 'doctor',
    activeConsoleRoleId: 'quellon-captain',
  });

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.queryByRole('link', { name: 'Doctor' })).not.toBeInTheDocument();
});

it('composes a legacy createSession reply through hydration into the Press role card', async () => {
  useSessionStore.getState().reset();
  const legacySession = {
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'lobby' as const, ownerUid: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const player = {
    uid: 'u1', sessionId: 's1', displayName: 'Player', role: 'player' as const,
    seatId: null, joinedAt: '2026-01-01T00:00:00.000Z',
  };
  vi.mocked(httpsCallable).mockReturnValue(
    callableReturning({ data: { session: legacySession, player } }),
  );

  await createSession();

  expect(useSessionStore.getState().session).toMatchObject({
    pressEnabled: true,
    pressAvailabilityRevision: 0,
  });
  useSessionStore.getState().setMode('console');
  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('link', { name: /press officer/i })).toHaveAttribute('href', '/press');
});

it.each([
  [8, 'aegis'],
  [11, 'aegis'],
  [12, 'dione'],
  [18, 'dione'],
  [20, 'dione'],
] as const)('hydrates the %i-player legacy reply into the authoritative SNN host route', async (playerCount, shipId) => {
  useSessionStore.getState().reset();
  const session = {
    id: `s-${playerCount}`, name: 'Table one', joinCode: `${4000 + playerCount}`, phase: 'lobby' as const,
    playerCount, activeRoleIds: recommendedRoleIds(playerCount), ownerUid: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const player = {
    uid: 'u1', sessionId: session.id, displayName: 'Player', role: 'player' as const,
    seatId: null, joinedAt: '2026-01-01T00:00:00.000Z',
  };
  vi.mocked(httpsCallable).mockReturnValue(
    callableReturning({ data: { session, player } }),
  );

  await createSession();
  useSessionStore.getState().setMode('press');
  const view = render(
    <MemoryRouter initialEntries={['/press']}>
      <Routes><Route path="/press" element={<SessionMode mode="press" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('region', { name: /shuttle systems/i })).toHaveTextContent(
    new RegExp(`docked.*${shipId}`, 'i'),
  );
  view.unmount();
});

it('keeps a valid persisted nondefault SNN docking and its visit history during create hydration', async () => {
  useSessionStore.getState().reset();
  const session = {
    id: 's-visit', name: 'Table one', joinCode: '4999', phase: 'lobby' as const,
    playerCount: 20, activeRoleIds: recommendedRoleIds(20), ownerUid: 'u1',
    shuttleDockings: [{ shuttleId: 'snn-press-shuttle', shipId: 'aegis', dockedAt: 'TURN 3' }],
    shuttleVisitLog: [{
      id: 'snn-visit-3', shuttleId: 'snn-press-shuttle', shipId: 'aegis',
      action: 'docked' as const, occurredAt: 'TURN 3',
    }],
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const player = {
    uid: 'u1', sessionId: session.id, displayName: 'Player', role: 'player' as const,
    seatId: null, joinedAt: '2026-01-01T00:00:00.000Z',
  };
  vi.mocked(httpsCallable).mockReturnValue(
    callableReturning({ data: { session, player } }),
  );

  await createSession();

  expect(useSessionStore.getState().session?.shuttleDockings).toEqual(session.shuttleDockings);
  expect(useSessionStore.getState().session?.shuttleVisitLog).toEqual(session.shuttleVisitLog);
});

it('composes a createSession snapshot into an enabled Press role card', () => {
  const session = useSessionStore.getState().session;
  const me = useSessionStore.getState().me;
  if (!session || !me) throw new Error('Expected the test session.');
  useSessionStore.getState().setGmInstance(null);
  useSessionStore.getState().setMe({ ...me, role: 'player' });
  useSessionStore.getState().setSession({
    ...session,
    activeRoleIds: recommendedRoleIds(9),
    pressEnabled: true,
  });

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('link', { name: /press officer/i })).toHaveAttribute('href', '/press');
});

it('holds the Press card closed with the server reason until the split fleet places the member or rejoins', () => {
  const heldReason = 'Press opens once the facilitator places you in your part of the fleet.';
  const session = useSessionStore.getState().session;
  const me = useSessionStore.getState().me;
  if (!session || !me) throw new Error('Expected the test session.');
  useSessionStore.getState().setGmInstance(null);
  // A mid-split joiner with no role, seat or console: the member projection
  // names no part for their broadcasts while they wait for the facilitator.
  useSessionStore.getState().setMe({ ...me, role: 'player', assignedRoleId: null, activeConsoleRoleId: null });
  useSessionStore.getState().setSession({
    ...session, phase: 'active', pressEnabled: true, fleetPartitionRevision: 2,
    broadcastAudience: { vesselIds: [] },
  });

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes>
        <Route path="/console" element={<SessionMode mode="console" />} />
        <Route path="/press" element={<p>SNN console</p>} />
      </Routes>
    </MemoryRouter>,
  );

  const held = screen.getByRole('button', { name: /press officer/i });
  expect(held).toBeDisabled();
  expect(held).toHaveAccessibleDescription(heldReason);
  expect(screen.getByText(heldReason)).toBeVisible();
  expect(screen.queryByRole('link', { name: /press officer/i })).not.toBeInTheDocument();

  // Placement gives the member a role on their ship.
  act(() => useSessionStore.getState().setMe({ ...me, role: 'player', assignedRoleId: 'admiral', activeConsoleRoleId: null }));
  expect(screen.getByRole('link', { name: /press officer/i })).toHaveAttribute('href', '/press');
  expect(screen.queryByText(heldReason)).not.toBeInTheDocument();

  // A roleless member is held again, then the parts rejoin: the partition
  // revision stays on the session, but no part confines the member any more.
  act(() => useSessionStore.getState().setMe({ ...me, role: 'player', assignedRoleId: null, activeConsoleRoleId: null }));
  expect(screen.getByRole('button', { name: /press officer/i })).toBeDisabled();
  act(() => useSessionStore.getState().setSession({
    ...session, phase: 'active', pressEnabled: true, fleetPartitionRevision: 3,
  }));
  expect(screen.getByRole('link', { name: /press officer/i })).toHaveAttribute('href', '/press');
  expect(screen.queryByText(heldReason)).not.toBeInTheDocument();
});

// Table parity (A2): a member held for placement sees an empty ticker and roster,
// so the role screen says why and what happens next.
it('tells a member held for placement why they are held and what happens next', () => {
  const status = 'The fleet is split. The facilitator will place you with a ship and give you a role. ' +
    'Until then you hear no part\u2019s broadcasts.';
  const session = useSessionStore.getState().session;
  const me = useSessionStore.getState().me;
  if (!session || !me) throw new Error('Expected the test session.');
  useSessionStore.getState().setGmInstance(null);
  useSessionStore.getState().setMe({ ...me, role: 'player', assignedRoleId: null, activeConsoleRoleId: null });
  useSessionStore.getState().setSession({
    ...session, phase: 'active', fleetPartitionRevision: 2, broadcastAudience: { vesselIds: [] },
  });

  render(<MemoryRouter initialEntries={['/console']}><Routes>
    <Route path="/console" element={<SessionMode mode="console" />} />
  </Routes></MemoryRouter>);

  expect(screen.getByRole('status', { name: 'Awaiting placement' })).toHaveTextContent(status);

  act(() => useSessionStore.getState().setMe({ ...me, role: 'player', assignedRoleId: 'admiral', activeConsoleRoleId: null }));
  expect(screen.queryByRole('status', { name: 'Awaiting placement' })).not.toBeInTheDocument();
});

it('hides Press discovery when the authoritative toggle is disabled, independent of core roles', () => {
  const session = useSessionStore.getState().session;
  const me = useSessionStore.getState().me;
  if (!session || !me) throw new Error('Expected the test session.');
  useSessionStore.getState().setGmInstance(null);
  useSessionStore.getState().setMe({ ...me, role: 'player' });
  useSessionStore.getState().setSession({
    ...session,
    activeRoleIds: [...recommendedRoleIds(9), 'press-officer'],
    pressEnabled: false,
  });

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.queryByRole('link', { name: /press officer/i })).not.toBeInTheDocument();
});

it('hides the GM Console from non-GM role selection', () => {
  const state = useSessionStore.getState();
  state.setMe({ ...state.me!, role: 'player' });
  state.setGmInstance(null);
  state.setMode('console');

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.queryByRole('link', { name: /gm console/i })).not.toBeInTheDocument();
});

it('returns a direct disabled Press route to role selection', () => {
  useSessionStore.getState().setMode('press');
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...session, pressEnabled: false });

  render(
    <MemoryRouter initialEntries={['/press']}>
      <Routes>
        <Route path="/press" element={<SessionMode mode="press" />} />
        <Route path="/console" element={<p>Role selection</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByText('Role selection')).toBeInTheDocument();
});

it('groups every ship role by its world of origin without exposing ship actions', () => {
  useSessionStore.getState().setMode('console');
  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes>
        <Route path="/roles" element={<p>Roles route</p>} />
        <Route path="/console" element={<SessionMode mode="console" />} />
        <Route path="/ships/:shipId" element={<p>Joined ship</p>} />
      </Routes>
    </MemoryRouter>,
  );

  const earth = screen.getByRole('region', { name: /old nations of earth/i });
  const colonies = screen.getByRole('region', { name: /new nations of the colonies/i });

  expect(screen.getByRole('heading', { name: 'Old Nations of Earth' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: /old nations of earth.*council/i }))
    .not.toBeInTheDocument();

  for (const ship of ['AEGIS', 'Dione', 'Icebreaker', 'Capybara']) {
    expect(within(earth).getByRole('article', { name: new RegExp(ship, 'i') })).toBeInTheDocument();
  }
  for (const ship of ['Shepherd', 'Quellon', 'Refinery 124']) {
    expect(within(colonies).getByRole('article', { name: new RegExp(ship, 'i') })).toBeInTheDocument();
  }

  expect(screen.getAllByRole('img')).toHaveLength(7);
  expect(screen.getByText(/chief guardian, armed with weapon batteries/i)).toBeInTheDocument();
  expect(screen.getByText(/produces food for the fleet/i)).toBeInTheDocument();
  expect(screen.getByText(/provides strytium fuel/i)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /view aegis station overview/i }))
    .toHaveAttribute('href', '/ships/aegis/roles');
  expect(screen.queryByRole('link', { name: /join aegis ship/i })).not.toBeInTheDocument();
  expect(screen.getByRole('img', { name: /interstellar council service navy flag/i }))
    .toHaveAttribute('data-shared-flag', 'aegis');
});

it('sends every staffed ship through its role picker', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setMode('console');
  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes>
        <Route path="/roles" element={<p>Roles route</p>} />
        <Route path="/console" element={<SessionMode mode="console" />} />
        <Route path="/ships/:shipId/roles" element={<p>Ship roles</p>} />
      </Routes>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('link', { name: /view capybara station overview/i }));

  expect(screen.getByText('Ship roles')).toBeInTheDocument();
  expect(useSessionStore.getState().mode).toBe('console');
});

it('removes Capybara from the joinable fleet when the GM disables it', () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...session, capybaraEnabled: false });
  useSessionStore.getState().setMode('console');

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes>
        <Route path="/console" element={<SessionMode mode="console" />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.queryByRole('link', { name: /view capybara station overview/i })).not.toBeInTheDocument();
  expect(screen.getAllByRole('img')).toHaveLength(6);
});

it('does not surface the expansion ship from a base roster with Capybara enabled', () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...session,
    playerCount: 8,
    expansion: 'base',
    capybaraEnabled: true,
    activeRoleIds: recommendedRoleIds(8),
    activeVesselIds: ['aegis', 'icebreaker', 'shepherd', 'quellon', 'refinery-124'],
  });
  useSessionStore.getState().setMode('console');

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.queryByRole('link', { name: /view capybara station overview/i })).not.toBeInTheDocument();
  expect(screen.getAllByRole('img')).toHaveLength(5);
});

it.each([19, 20] as const)('keeps Capybara visible for the canonical %i-player expansion roster', playerCount => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...session,
    playerCount,
    expansion: 'capybara',
    capybaraEnabled: true,
    activeRoleIds: recommendedRoleIds(playerCount),
    activeVesselIds: ['aegis', 'dione', 'icebreaker', 'capybara', 'shepherd', 'quellon', 'refinery-124'],
  });
  useSessionStore.getState().setMode('console');

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('link', { name: /view capybara station overview/i })).toBeInTheDocument();
  expect(screen.getAllByRole('img')).toHaveLength(7);
});

it('removes Dione from the joinable fleet when the GM disables it', () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...session, dioneEnabled: false });
  useSessionStore.getState().setMode('console');

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes>
        <Route path="/console" element={<SessionMode mode="console" />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.queryByRole('link', { name: /view dione station overview/i })).not.toBeInTheDocument();
  expect(screen.getAllByRole('img')).toHaveLength(6);
});

it('hides disabled roles and offers enabled Joint Engineering Union stations', () => {
  const session = useSessionStore.getState().session;
  const me = useSessionStore.getState().me;
  if (!session || !me) throw new Error('Expected the test session.');
  useSessionStore.getState().setGmInstance(null);
  useSessionStore.getState().setMe({ ...me, role: 'player' });
  useSessionStore.getState().setSession({
    ...session,
    activeRoleIds: recommendedRoleIds(9),
    pressEnabled: false,
  });

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.queryByRole('link', { name: /press officer/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /view dione station overview/i })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: /quellon.*refinery engineer/i }))
    .toHaveAttribute('href', '/union/roles/joint-engineering-quellon-refinery');
});

it('does not advertise a Union station when its paired engineers are also active', () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({
    ...session,
    activeRoleIds: [
      'admiral',
      'quellon-engineer',
      'refinery-124-engineer',
      'joint-engineering-quellon-refinery',
    ],
  });

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.queryByRole('link', { name: /quellon.*refinery engineer/i })).not.toBeInTheDocument();
});

it('keeps the full catalog visible to a non-GM with an active command role', () => {
  const me = useSessionStore.getState().me;
  if (!me) throw new Error('Expected the test player.');
  useSessionStore.getState().setGmInstance(null);
  useSessionStore.getState().setMe({
    ...me,
    role: 'player',
    activeConsoleRoleId: 'dione-engineer',
  });

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes>
        <Route path="/console" element={<SessionMode mode="console" />} />
        <Route path="/ships/dione/roles/dione-engineer" element={<p>Locked role</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: /stations and consoles/i })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /dione.*engineer.*held by you/i })).toHaveAttribute(
    'href', '/ships/dione/roles/dione-engineer',
  );
  expect(screen.queryByText('Locked role')).not.toBeInTheDocument();
});

it('shows public seat state and searches without issuing a claim', async () => {
  const user = userEvent.setup();
  const state = useSessionStore.getState();
  const session = state.session;
  const me = state.me;
  if (!session || !me) throw new Error('Expected the test session.');
  state.setMe({ ...me, role: 'player' });
  state.setGmInstance(null);
  state.setSession({ ...session, activeRoleIds: ['admiral', 'dione-engineer'], setupRevision: 3 });
  state.setSeats([
    {
      id: 'admiral', sessionId: session.id, roleId: 'admiral', label: 'AEGIS // Admiral',
      factionId: 'aegis', status: 'claimed', holderUid: 'other', claimedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'dione-engineer', sessionId: session.id, roleId: 'dione-engineer', label: 'Dione // Engineer',
      factionId: 'dione', status: 'open', holderUid: null, claimedAt: null,
    },
  ]);

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('link', { name: /admiral.*claimed.*read-only/i })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /dione.*engineer.*open/i })).toBeInTheDocument();
  await user.type(screen.getByRole('searchbox', { name: /filter consoles/i }), 'dione engineer');
  expect(screen.getByRole('link', { name: /dione.*engineer.*open/i })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /admiral.*claimed.*read-only/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /press officer/i })).not.toBeInTheDocument();
  expect(useSessionStore.getState().seats[0]?.status).toBe('claimed');
});

it('does not redirect a player back into Dione after the GM disables it', () => {
  const session = useSessionStore.getState().session;
  const me = useSessionStore.getState().me;
  if (!session || !me) throw new Error('Expected the test session.');
  useSessionStore.getState().setGmInstance(null);
  useSessionStore.getState().setMe({
    ...me,
    role: 'player',
    activeConsoleRoleId: 'dione-engineer',
  });
  useSessionStore.getState().setSession({ ...session, dioneEnabled: false });

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes>
        <Route path="/console" element={<SessionMode mode="console" />} />
        <Route path="/ships/dione/roles/dione-engineer" element={<p>Dione console</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: /stations and consoles/i })).toBeInTheDocument();
  expect(screen.queryByText('Dione console')).not.toBeInTheDocument();
});

it('lets a GM reach every ship observer when command roles are disabled', () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected the test session.');
  useSessionStore.getState().setSession({ ...session, activeRoleIds: [] });

  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('link', { name: /view aegis station overview/i })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /view refinery 124 station overview/i })).toBeInTheDocument();
});

// Review 8 N2 (#620): a cleared record lifts the escape screen, and the stations
// screen a player returns to says why.
it('tells a crew member this cycle that the facilitator cleared their escape record', () => {
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'u1', currentTurn: 4,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' } as never,
    { uid: 'u2', sessionId: 's1', displayName: 'Player', role: 'player', seatId: null, assignedRoleId: 'admiral',
      joinedAt: '2026-01-01T00:00:00.000Z',
      escapeRepair: { requestId: 'repair-1', outcome: 'cleared', replaced: '{}', actorUid: 'u1', cycle: 4,
        recordedAt: '2026-12-03T14:00:00.000Z' } } as never,
  );
  render(
    <MemoryRouter initialEntries={['/console']}>
      <Routes><Route path="/console" element={<SessionMode mode="console" />} /></Routes>
    </MemoryRouter>,
  );
  expect(screen.getByRole('status', { name: 'Escape record repair' })).toHaveTextContent(
    'The facilitator repaired your escape record in Cycle 4. You hold no lost ship, so there is no escape to make.');
});

// #645 round 3: the roster's escape notice names the ship by its printed name, never its id.
it('names a destroyed ship in the roster escape notice by its printed name', () => {
  const state = useSessionStore.getState();
  state.setIdentity({ ...state.session!, phase: 'active' }, {
    uid: 'u2', sessionId: 's1', displayName: 'Crew', role: 'player', seatId: 'refinery-124-pdf-colonel',
    assignedRoleId: 'refinery-124-pdf-colonel', joinedAt: '2026-01-01T00:00:00.000Z',
    escapeState: { status: 'pending', shipId: 'refinery-124', destructionEventId: 'destroyed-refinery-124', revision: 1 },
  });
  render(<MemoryRouter initialEntries={['/console']}><Routes>
    <Route path="/console" element={<SessionMode mode="console" />} />
  </Routes></MemoryRouter>);
  expect(within(screen.getByRole('region', { name: 'Your ship' })).getByRole('heading', { level: 2 }))
    .toHaveTextContent(/^REFINERY 124 destroyed$/);
});
