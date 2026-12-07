import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useSessionStore } from '@/store/useSessionStore';
import type { WolfAttackMemberView } from '@/types/game';
import ShipConsole from './ShipConsole';

vi.mock('@/lib/sessionService', () => ({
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
  refreshCommissarPurgeAuthority: vi.fn(async () => null),
  getAegisCommandAndControl: vi.fn(async () => ({
    type: 'aegis-command-and-control-view', sessionId: 's1', turn: 1, revision: 0,
    eligible: false, commanderAssigned: false, rerollsFinalized: false,
    reason: 'waiting', targets: [],
  })),
  applyAegisCommandAndControl: vi.fn(),
  popShipConfetti: vi.fn(),
  selectConsoleRole: vi.fn(),
}));

vi.mock('@/lib/firestore', () => ({
  subscribeWolfAttackMemberView: vi.fn((_sessionId: string, onView: (view: WolfAttackMemberView | null) => void) => {
    onView(null);
    return vi.fn();
  }),
  subscribeShipConfetti: vi.fn(() => vi.fn()),
  subscribeDamageDraws: vi.fn(() => vi.fn()),
  subscribeConnectedPlayers: vi.fn(() => vi.fn()),
  subscribeVipCards: vi.fn(() => vi.fn()),
}));

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'u1', currentTurn: 1,
    createdAt: '2026-09-07T00:00:00.000Z', updatedAt: '2026-09-07T00:00:00.000Z',
    shipResources: { aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 9 } },
    shipUnrest: { aegis: 2 }, shipSurvivors: { aegis: 2500 },
    shipConsoleLocks: { aegis: false }, shipNavigationLogs: { aegis: [] },
  }, {
    uid: 'u1', sessionId: 's1', displayName: 'Admiral', role: 'player',
    seatId: 'admiral', assignedRoleId: 'admiral',
    activeConsoleRoleId: 'admiral', joinedAt: '2026-09-07T00:00:00.000Z',
  });
  useSessionStore.getState().setMode('console');
  useSessionStore.getState().setConnection('live');
});

function renderShip() {
  return render(<MemoryRouter initialEntries={['/ships/aegis/roles/admiral']}>
    <Routes><Route path="/ships/:shipId/roles/:roleId" element={<ShipConsole />} /></Routes>
  </MemoryRouter>);
}

it('links the ship workspace to its stores and shuttle docking sections', async () => {
  const user = userEvent.setup();
  renderShip();

  await user.click(screen.getByRole('button', { name: 'Navigation' }));
  const sections = screen.getByRole('navigation', { name: 'Ship sections' });
  const stores = screen.getByRole('region', { name: 'AEGIS resource stores' });
  const dockings = screen.getByRole('region', { name: 'AEGIS shuttlebay' });
  expect(stores).toHaveAttribute('id', 'aegis-resource-stores');
  expect(dockings).toHaveAttribute('id', 'aegis-shuttlebay');
  expect(sections.querySelector('a[href="#aegis-resource-stores"]')).toHaveTextContent('Resource stores');
  expect(sections.querySelector('a[href="#aegis-shuttlebay"]')).toHaveTextContent('Shuttle docking history');
});

it('lets a ship hide resource stores and census independently in its local view', async () => {
  const user = userEvent.setup();
  renderShip();

  expect(screen.getByRole('region', { name: 'AEGIS resource stores' })).toBeVisible();
  expect(screen.getByRole('region', { name: 'AEGIS census' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: /hide resource stores/i }));
  expect(screen.getByText(/resource stores.*hidden from ship view/i)).toBeVisible();
  expect(screen.queryByRole('listitem', { name: 'Strytium Fuel: 4' })).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: /hide unrest and population/i }));
  expect(screen.getByText(/unrest and population.*hidden from ship view/i)).toBeVisible();
  expect(screen.queryByText('2 / 7')).not.toBeInTheDocument();
});

it('hides location contents without removing the ship coordinate knowledge', async () => {
  const current = useSessionStore.getState().session;
  if (!current) throw new Error('Expected session.');
  useSessionStore.getState().setSession({
    ...current,
    shipGalacticCoordinates: { aegis: '5143' },
    playerDiscovery: {
      groupId: 'fleet-1', shipId: 'aegis', currentCoordinate: '5143',
      fleetGroupVesselIds: ['aegis', 'dione'], pursuitValue: 6,
      knownCoordinates: ['0000', '5143', '6798'],
      knownSystems: { 'system-01': '0000', 'system-02': '5143', 'system-03': '6798' },
      pursuitDistance: 1, navigationLogs: [], revision: 4,
    },
    currentGroupCandidateReveals: {
      groupId: 'fleet-1', revision: 4,
      candidateReveals: [{ code: 'O', title: 'Deep Nebula' }],
    },
  });
  const currentPlayer = useSessionStore.getState().me;
  if (!currentPlayer) throw new Error('Expected player identity.');
  const updatedSession = useSessionStore.getState().session;
  if (!updatedSession) throw new Error('Expected session after update.');
  useSessionStore.getState().setIdentity(updatedSession, { ...currentPlayer, fleetGroupId: 'fleet-1' });
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const user = userEvent.setup();
  renderShip();

  expect(screen.getByRole('region', { name: 'Candidate discoveries' }))
    .toHaveTextContent('Deep Nebula');
  await user.click(screen.getByRole('button', { name: 'Hide location contents' }));
  expect(screen.queryByRole('region', { name: 'Candidate discoveries' })).not.toBeInTheDocument();
  expect(useSessionStore.getState().session?.playerDiscovery?.knownCoordinates).toContain('6798');
  expect(useSessionStore.getState().session?.currentGroupCandidateReveals?.candidateReveals)
    .toEqual([{ code: 'O', title: 'Deep Nebula' }]);
  await user.click(screen.getByRole('button', { name: 'Show location contents' }));
  expect(screen.getByRole('region', { name: 'Candidate discoveries' }))
    .toHaveTextContent('Deep Nebula');
  await user.click(screen.getByRole('button', { name: 'Hide location contents' }));

  await user.click(screen.getByRole('button', { name: 'Navigation' }));
  const map = await screen.findByRole('region', { name: 'Ship navigation map' });
  expect(map).toHaveTextContent('Current ship // 5143');
  expect(map).toHaveTextContent('6798');
  const group = await screen.findByRole('region', { name: 'Current fleet and location' });
  // Table parity (A3): the internal group id is not player copy; a fleet that never split is the whole fleet.
  expect(group).not.toHaveTextContent('FLEET-1');
  expect(group).toHaveTextContent('The whole fleet');
  expect(group).toHaveTextContent('AEGIS // DIONE');
  expect(group).toHaveTextContent('6 / 10');
  expect(group).toHaveTextContent('Ordinary communicationsThe whole fleet');
});

it('does not show another ship knowledge on the currently viewed ship map', async () => {
  const current = useSessionStore.getState().session;
  if (!current) throw new Error('Expected session.');
  useSessionStore.getState().setSession({
    ...current,
    shipGalacticCoordinates: { aegis: '0000' },
    shipNavigationLogs: { aegis: [], dione: [] },
    playerDiscovery: {
      groupId: 'fleet-1', shipId: 'dione', currentCoordinate: '6798',
      knownCoordinates: ['0000', '6798'],
      knownSystems: { 'system-01': '0000', 'system-16': '6798' },
      pursuitDistance: 6, navigationLogs: [], revision: 5,
    },
  });
  const player = useSessionStore.getState().me;
  const session = useSessionStore.getState().session;
  if (!player || !session) throw new Error('Expected current session and player.');
  useSessionStore.getState().setIdentity(session, { ...player, fleetGroupId: 'fleet-1' });
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const user = userEvent.setup();
  renderShip();

  await user.click(screen.getByRole('button', { name: 'Navigation' }));
  const map = await screen.findByRole('region', { name: 'Ship navigation map' });
  expect(map).toHaveTextContent('Current ship // 0000');
  expect(map).not.toHaveTextContent('6798');
  expect(map.querySelector('[data-system-coordinate="6798"]')).toBeNull();
});

it('keeps navigation and maintenance available with a legacy engaged ICN lock', async () => {
  const user = userEvent.setup();
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected session.');
  // A whole Team Phase clock far in the future: a player's Team action fails closed without one (#679, #617 round 4).
  useSessionStore.getState().setSession({ ...session, shipConsoleLocks: { aegis: true },
    turnPhase: { turn: 1, teamPhaseEndsAt: '2999-01-01T00:10:00.000Z', openAirspaceEndsAt: '2999-01-01T00:25:00.000Z', airspace: { state: 'restricted', tickerActive: true, pressAccess: false } } });
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  renderShip();

  expect(screen.queryByRole('region', { name: 'ICN console lock' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /ICN console lock/i })).not.toBeInTheDocument();
  const maintenance = screen.getByRole('button', { name: /begin maintenance/i });
  expect(maintenance).toBeEnabled();
  maintenance.focus();
  expect(maintenance).toHaveFocus();
  const navigation = screen.getByRole('button', { name: 'Navigation' });
  navigation.focus();
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('region', { name: 'Ship navigation map' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Resource stores' })).toHaveAttribute('href', '#aegis-resource-stores');
});

it('removes the ICN control at cycle zero while retaining the maintenance cycle gate', () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, currentTurn: 0, shipConsoleLocks: { aegis: true } });
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  renderShip();

  expect(screen.queryByRole('button', { name: /ICN console lock/i })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /begin maintenance/i })).toBeDisabled();
});

it('mounts the Deep Nebula long jump for a crew whose fleet group discovered the Nebula', async () => {
  const { createCommandClient } = await import('@/lib/commandClient');
  const { CommandClientContext } = await import('@/lib/commandClientContext');
  const { createInMemoryCommandTransport } = await import('@/lib/inMemoryCommandTransport');
  const transport = createInMemoryCommandTransport((callable) => {
    if (callable !== 'getNebulaJumpWorkspace') throw new Error(`Unexpected ${callable}`);
    return {
      type: 'nebula-jump-workspace', sessionId: 's1', groupId: 'fleet-1', cycle: 1, coordinate: '0408',
      ships: [{ shipId: 'aegis', status: 'awaiting', canAttempt: true, fuelCost: 6, revision: 0 }],
    };
  });
  const current = useSessionStore.getState().session;
  const me = useSessionStore.getState().me;
  if (!current || !me) throw new Error('Expected session identity.');
  useSessionStore.getState().setIdentity({
    ...current,
    currentGroupCandidateReveals: { groupId: 'fleet-1', revision: 4, candidateReveals: [{ code: 'O', title: 'Deep Nebula' }] },
  }, { ...me, fleetGroupId: 'fleet-1' });
  useSessionStore.getState().setSessionSnapshotFreshness('server');

  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <MemoryRouter initialEntries={['/ships/aegis/roles/admiral']}>
      <Routes><Route path="/ships/:shipId/roles/:roleId" element={<ShipConsole />} /></Routes>
    </MemoryRouter>
  </CommandClientContext.Provider>);

  const panel = await screen.findByRole('region', { name: 'Deep Nebula long jump' });
  expect(await screen.findByRole('button', { name: 'Attempt AEGIS long jump // 6 fuel' })).toBeVisible();
  expect(panel).toHaveTextContent('AEGIS // awaiting long jump.');
});

it('tells the crew of a ship that reached New Eden why its actions closed and keeps the way back (#580)', () => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected session.');
  useSessionStore.getState().setSession({
    ...session, currentTurn: 4, shipActionClosures: { aegis: { reason: 'reached-new-eden', cycle: 4 } },
  });
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  renderShip();

  expect(screen.getByText(/AEGIS reached New Eden in Cycle 4/)).toBeVisible();
  expect(screen.getByText(/fleet actions are closed/i)).toBeVisible();
  expect(screen.getByRole('button', { name: /begin maintenance/i })).toBeDisabled();
  expect(screen.getByRole('link', { name: 'View ship consoles' })).toHaveAttribute('href', '/ships/aegis/roles');
});

it.each([
  ['ring', 'AEGIS reached New Eden through the Ancient Jump Ring in Cycle 4'],
  ['nebula', 'AEGIS reached New Eden through the Deep Nebula in Cycle 4'],
] as const)('names how the ship reached New Eden (%s) on the closed console (#587)', (via, line) => {
  const session = useSessionStore.getState().session;
  if (!session) throw new Error('Expected session.');
  useSessionStore.getState().setSession({
    ...session, currentTurn: 4, shipActionClosures: { aegis: { reason: 'reached-new-eden', via, cycle: 4 } },
  });
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  renderShip();

  expect(screen.getByText(new RegExp(line))).toBeVisible();
  expect(screen.getByRole('button', { name: /begin maintenance/i })).toBeDisabled();
});
