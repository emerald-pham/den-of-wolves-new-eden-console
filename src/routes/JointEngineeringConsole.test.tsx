import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useSessionStore } from '@/store/useSessionStore';
import { recommendedRoleIds } from '@/data/rolePresets';
import JointEngineeringConsole from './JointEngineeringConsole';

vi.mock('@/lib/sessionService', () => ({
  selectConsoleRole: vi.fn().mockResolvedValue(undefined),
}));
const { selectConsoleRole } = await import('@/lib/sessionService');

beforeEach(() => {
  vi.mocked(selectConsoleRole).mockReset();
  vi.mocked(selectConsoleRole).mockResolvedValue(undefined);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'lobby', ownerUid: 'u1',
    activeRoleIds: recommendedRoleIds(14),
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  }, {
    uid: 'u1', sessionId: 's1', displayName: 'Player', role: 'player', seatId: null,
    joinedAt: '2026-01-01T00:00:00.000Z',
  });
  useSessionStore.getState().setMode('console');
});

it('keeps engineering controls read-only when its role claim is rejected', async () => {
  vi.mocked(selectConsoleRole).mockRejectedValueOnce(new Error('Role already held.'));
  useSessionStore.getState().setConnection('live');

  render(
    <MemoryRouter initialEntries={['/union/roles/joint-engineering-quellon-refinery']}>
      <Routes><Route path="/union/roles/:roleId" element={<JointEngineeringConsole />} /></Routes>
    </MemoryRouter>,
  );

  const begin = screen.getByRole('button', { name: /begin maintenance cycle/i });
  expect(begin).toBeDisabled();
  await waitFor(() => expect(selectConsoleRole).toHaveBeenCalledWith(
    'joint-engineering-quellon-refinery',
  ));
  expect(begin).toBeDisabled();
});

it('does not claim a non-union role from a malformed station route', async () => {
  vi.mocked(selectConsoleRole).mockRejectedValueOnce(new Error('Role route is invalid.'));

  render(
    <MemoryRouter initialEntries={['/union/roles/admiral']}>
      <Routes>
        <Route path="/console" element={<p>Role selection</p>} />
        <Route path="/union/roles/:roleId" element={<JointEngineeringConsole />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByText('Role selection')).toBeInTheDocument();
  await act(async () => { await Promise.resolve(); });
  expect(selectConsoleRole).not.toHaveBeenCalled();
});

it('does not claim a union role while another console is held', async () => {
  const me = useSessionStore.getState().me;
  if (!me) throw new Error('Expected the test player.');
  useSessionStore.getState().setMe({ ...me, activeConsoleRoleId: 'admiral' });

  render(
    <MemoryRouter initialEntries={['/union/roles/joint-engineering-quellon-refinery']}>
      <Routes>
        <Route path="/ships/aegis/roles/admiral" element={<p>Admiral console</p>} />
        <Route path="/union/roles/:roleId" element={<JointEngineeringConsole />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: /joint engineering union/i })).toBeInTheDocument();
  expect(screen.getByText(/read.?only/i)).toBeInTheDocument();
  await act(async () => { await Promise.resolve(); });
  expect(selectConsoleRole).not.toHaveBeenCalled();
});

it('lets a GM open an enabled union station and return to role selection', async () => {
  const user = userEvent.setup();
  const me = useSessionStore.getState().me;
  if (!me) throw new Error('Expected the test player.');
  useSessionStore.getState().setMe({ ...me, role: 'gm' });
  useSessionStore.getState().setGmInstance({
    id: 'gm-1', sessionId: 's1', uid: 'u1', name: 'GM', deviceLabel: 'Test',
    claimedAt: '2026-01-01T00:00:00.000Z',
  });
  render(
    <MemoryRouter initialEntries={['/union/roles/joint-engineering-quellon-refinery']}>
      <Routes>
        <Route path="/console" element={<p>Role selection</p>} />
        <Route path="/union/roles/:roleId" element={<JointEngineeringConsole />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByRole('heading', { name: /joint engineering union/i })).toBeInTheDocument();
  expect(screen.getByText(/quellon.*refinery engineer/i)).toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: /back to role selection/i }));
  expect(screen.getByText('Role selection')).toBeInTheDocument();
});

it('lets a non-GM engineer return to role selection without releasing the held station', async () => {
  const user = userEvent.setup();
  const me = useSessionStore.getState().me;
  if (!me) throw new Error('Expected the test player.');
  useSessionStore.getState().setMe({
    ...me,
    activeConsoleRoleId: 'joint-engineering-quellon-refinery',
  });

  render(
    <MemoryRouter initialEntries={['/union/roles/joint-engineering-quellon-refinery']}>
      <Routes>
        <Route path="/console" element={<p>Role selection</p>} />
        <Route path="/union/roles/:roleId" element={<JointEngineeringConsole />} />
      </Routes>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('link', { name: 'Back to role selection' }));
  expect(screen.getByText('Role selection')).toBeVisible();
  expect(useSessionStore.getState().me?.activeConsoleRoleId)
    .toBe('joint-engineering-quellon-refinery');
});

it('keeps an engineer at a held station if the GM disables it', () => {
  const session = useSessionStore.getState().session;
  const me = useSessionStore.getState().me;
  if (!session || !me) throw new Error('Expected test session state.');
  useSessionStore.getState().setSession({ ...session, activeRoleIds: [] });
  useSessionStore.getState().setMe({
    ...me,
    activeConsoleRoleId: 'joint-engineering-quellon-refinery',
  });

  render(
    <MemoryRouter initialEntries={['/union/roles/joint-engineering-quellon-refinery']}>
      <Routes>
        <Route path="/console" element={<p>Role selection</p>} />
        <Route path="/union/roles/:roleId" element={<JointEngineeringConsole />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: /joint engineering union/i })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /open wobbly shuttle console/i })).not.toBeInTheDocument();
});

it('freezes engineering controls during endgame evaluation', () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected a session.');
  useSessionStore.getState().setSession({ ...session, phase: 'debrief' });
  const me = useSessionStore.getState().me;
  if (!me) throw new Error('Expected a player.');
  useSessionStore.getState().setMe({ ...me, activeConsoleRoleId: 'joint-engineering-quellon-refinery' });

  render(
    <MemoryRouter initialEntries={['/union/roles/joint-engineering-quellon-refinery']}>
      <Routes><Route path="/union/roles/:roleId" element={<JointEngineeringConsole />} /></Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('status')).toHaveTextContent(/endgame evaluation.*engineering controls are frozen/i);
  expect(screen.getByRole('button', { name: /begin maintenance cycle/i })).toBeDisabled();
});

it('switches between the assigned ships’ engineering reference systems', async () => {
  render(<MemoryRouter initialEntries={['/union/roles/joint-engineering-quellon-refinery']}>
    <Routes><Route path="/union/roles/:roleId" element={<JointEngineeringConsole />} /></Routes>
  </MemoryRouter>);
  expect(screen.getByRole('link', { name: /open wobbly shuttle console/i }))
    .toHaveAttribute('href', '/shuttles/wobbly');
  expect(screen.queryByRole('link', { name: /open condor shuttle console/i })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Water Production' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Refinery 124' }));
  expect(screen.getByRole('heading', { name: 'Fuel Refinery' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Quellon' }));
  expect(screen.getByRole('heading', { name: 'Water Production' })).toBeInTheDocument();
});

it('gives the alternate Union engineer only Shepherd, Icebreaker, and Ally', async () => {
  render(<MemoryRouter initialEntries={['/union/roles/joint-engineering-shepherd-icebreaker']}>
    <Routes><Route path="/union/roles/:roleId" element={<JointEngineeringConsole />} /></Routes>
  </MemoryRouter>);

  expect(screen.getByRole('link', { name: /open ally shuttle console/i }))
    .toHaveAttribute('href', '/shuttles/ally');
  expect(screen.queryByRole('link', { name: /open wobbly shuttle console/i })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Shepherd' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('heading', { name: 'Advanced Hydroponics' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Icebreaker' }));
  expect(screen.getByRole('heading', { name: 'Mining Drone Control' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /quellon|refinery 124/i })).not.toBeInTheDocument();
});

// #645 (0.6.1): the union engineer stands aboard no ship of their own, so the server names no berth. While the fleet
// is split, one of their two ships can be in another part; its console read 0000 and its printed fuel.
it('tells the union engineer a ship in another part is unavailable instead of reading 0000', async () => {
  const state = useSessionStore.getState();
  const session = state.session;
  const me = state.me;
  if (!session || !me) throw new Error('Expected the test session.');
  state.setSession({ ...session, phase: 'active', currentTurn: 4, fleetPartitionRevision: 2,
    playerDiscovery: { groupId: 'fleet-1', fleetGroupVesselIds: ['quellon', 'aegis'], knownCoordinates: ['0000'],
      knownSystems: {}, pursuitDistance: 0, pursuitValue: 3, navigationLogs: [], revision: 4 } });
  state.setMe({ ...me, fleetGroupId: 'fleet-1', assignedRoleId: 'joint-engineering-quellon-refinery',
    seatId: 'joint-engineering-quellon-refinery', activeConsoleRoleId: 'joint-engineering-quellon-refinery',
    replacementStatus: null });

  render(
    <MemoryRouter initialEntries={['/union/roles/joint-engineering-quellon-refinery']}>
      <Routes><Route path="/union/roles/:roleId" element={<JointEngineeringConsole />} /></Routes>
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Refinery 124' }));

  const reading = (term: string) => screen.getByText(term, { selector: 'dt' }).nextElementSibling;
  expect(reading('Galactic coordinates')).toHaveTextContent(/^Unavailable$/);
  expect(reading('Fuel in stores')).toHaveTextContent(/^Unavailable$/);
  expect(screen.getByText('The Refinery 124 is in another part of the fleet, so its position, fuel and damage are '
    + 'unavailable here.')).toBeVisible();
});

// #645 (0.6.1, real-shell render): the session the client stores holds no discovery projection for the union engineer;
// their part is the split fleet's broadcast audience and member session scope.
it('tells the union engineer a ship in another part is unavailable from the member header alone', async () => {
  const state = useSessionStore.getState();
  const session = state.session;
  const me = state.me;
  if (!session || !me) throw new Error('Expected the test session.');
  state.setSession({ ...session, phase: 'active', currentTurn: 4, fleetPartitionRevision: 2,
    activeVesselIds: ['aegis', 'quellon', 'refinery-124'], broadcastAudience: { vesselIds: ['quellon', 'aegis'] },
    memberSessionScope: { groupId: 'fleet-1', vesselIds: ['quellon', 'aegis'], craftIds: [] } });
  state.setMe({ ...me, fleetGroupId: 'fleet-1', assignedRoleId: 'joint-engineering-quellon-refinery',
    seatId: 'joint-engineering-quellon-refinery', activeConsoleRoleId: 'joint-engineering-quellon-refinery',
    replacementStatus: null });

  render(
    <MemoryRouter initialEntries={['/union/roles/joint-engineering-quellon-refinery']}>
      <Routes><Route path="/union/roles/:roleId" element={<JointEngineeringConsole />} /></Routes>
    </MemoryRouter>,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Refinery 124' }));

  const reading = (term: string) => screen.getByText(term, { selector: 'dt' }).nextElementSibling;
  expect(reading('Galactic coordinates')).toHaveTextContent(/^Unavailable$/);
  expect(screen.getByText('The Refinery 124 is in another part of the fleet, so its position, fuel and damage are '
    + 'unavailable here.')).toBeVisible();
});
