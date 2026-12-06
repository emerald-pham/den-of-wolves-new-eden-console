import { readFileSync } from 'node:fs';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useSessionStore } from '@/store/useSessionStore';
import type { ReactNode } from 'react';
import type { GameSession } from '@/types/game';
import type * as MissionSupportServiceModule from '@/lib/gorgoneionMissionSupportService';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import RoleBrief from './RoleBrief';

const awayMissionMocks = vi.hoisted(() => ({
  subscribe: vi.fn(),
  makeActions: vi.fn(),
  readContext: vi.fn(),
}));

const missionSupportMocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  subscribe: vi.fn(),
  hasAuthority: vi.fn(),
}));

vi.mock('@/lib/awayMissionLifecycleService', () => ({
  subscribeToOwnAwayMissionLifecycles: awayMissionMocks.subscribe,
  createAwayMissionLifecycleActions: awayMissionMocks.makeActions,
  createCurrentAwayMissionLifecycleContext: awayMissionMocks.readContext,
}));

vi.mock('@/lib/gorgoneionMissionSupportService', async (importOriginal) => ({
  ...(await importOriginal<typeof MissionSupportServiceModule>()),
  confirmGorgoneionMissionSupportProjection: missionSupportMocks.confirm,
  hasCurrentGorgoneionMissionSupportAuthority: missionSupportMocks.hasAuthority,
  subscribeGorgoneionMissionSupportProjection: missionSupportMocks.subscribe,
}));

// The private Gorgoneion projection is read through an in-memory command transport.
let missionSupportTransport = createInMemoryCommandTransport();
const missionSupportReads = () => missionSupportTransport.calls
  .filter((call) => call.callable === 'getGorgoneionMissionSupportProjection');
function MissionSupportCommands({ children }: Readonly<{ children: ReactNode }>) {
  return <CommandClientContext.Provider value={createCommandClient(missionSupportTransport)}>
    {children}
  </CommandClientContext.Provider>;
}


beforeEach(() => {
  useSessionStore.getState().reset();
  missionSupportTransport = createInMemoryCommandTransport(() => ({
    status: 'available', sessionId: 's1', actorUid: 'u1', hostShipId: 'aegis', dockingRevision: 2,
    dealtCount: 0, cardIds: ['Q♣', 'A♥', '5♦', 'K♥', '4♥'],
  }));
  missionSupportMocks.confirm.mockReset().mockImplementation(async (projection: unknown) => projection);
  missionSupportMocks.subscribe.mockReset().mockReturnValue(() => {});
  missionSupportMocks.hasAuthority.mockReset().mockReturnValue(true);
  useSessionStore.getState().setIdentity(
    {
      id: 's1', name: 'Table one', joinCode: '4821', phase: 'casting', ownerUid: 'gm1',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      uid: 'u1', sessionId: 's1', displayName: 'Player', role: 'player', seatId: null,
      assignedRoleId: 'admiral', joinedAt: '2026-01-01T00:00:00.000Z',
    },
  );
  useSessionStore.getState().setRoleBrief({
    assignmentUid: 'u1', roleId: 'admiral', roleName: 'Admiral', vesselName: 'AEGIS',
    text: 'Coordinate the fleet.', commonRules: 'Keep this brief private.',
    ownedCraftIds: ['fighter-wing-alpha'], setupRevision: 1,
  });
});

function setGorgMissionRouteFixture({
  phase = 'active',
  connection = 'live',
  currentCaptain = true,
  freshness,
}: {
  readonly phase?: 'casting' | 'active';
  readonly connection?: 'idle' | 'live';
  readonly currentCaptain?: boolean;
  readonly freshness?: 'unknown' | 'cache' | 'server';
} = {}): void {
  const state = useSessionStore.getState();
  state.setSession({
    ...state.session!,
    phase,
    activeVesselIds: ['aegis'],
    smallShipStates: {
      gorgoneion: {
        id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 2,
        population: 1_000, unrest: 0,
        cycle: { step: 0, revision: 1, results: {}, charges: [], turn: 1,
          chargingSkipped: false, startedAt: '' },
      },
    },
  } as GameSession);
  if (currentCaptain) {
    const current = useSessionStore.getState();
    current.setMe({
      ...current.me!, assignedRoleId: null, replacementRoleId: 'gorgoneion-captain',
      replacementStatus: null, activeConsoleRoleId: null, seatId: null, connected: connection === 'live',
    });
    current.setRoleBrief({
      ...current.roleBrief!, roleId: 'gorgoneion-captain',
      roleName: 'Gorgoneion Captain', vesselName: 'Gorgoneion',
    });
  }
  useSessionStore.getState().setConnection(connection);
  useSessionStore.getState().setSessionSnapshotFreshness(
    freshness ?? (connection === 'live' ? 'server' : 'unknown'),
  );
}

it('renders the assigned role brief, common rules, and visible return control', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/console" element={<p>Station catalog</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByRole('heading', { name: 'Admiral' })).toBeVisible();
  expect(screen.getByText('Coordinate the fleet.')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Role-owned craft' })).toBeVisible();
  expect(screen.getByText('Fighter Wing Alpha')).toBeVisible();
  expect(screen.getByText('Printed owner')).toBeVisible();
  expect(screen.getByText('Wing Commander')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Phase rules' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Combat rules' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Action rules' })).toBeVisible();
  expect(screen.queryByText(/fighter count|current docking|holder uid/i)).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Common rules' })).toBeVisible();
  await user.click(screen.getByRole('link', { name: /return to station catalog/i }));
  expect(screen.getByText('Station catalog')).toBeInTheDocument();
});

it('mounts the away-mission workspace for the assigned player without changing the role-brief return route', async () => {
  awayMissionMocks.subscribe.mockClear();
  awayMissionMocks.subscribe.mockImplementation(() => vi.fn());
  const currentSession = useSessionStore.getState().session;
  useSessionStore.getState().setSession({ ...currentSession!, phase: 'active' });
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/console" element={<p>Station catalog</p>} />
      </Routes>
    </MemoryRouter>,
  );

  await waitFor(() => {
    expect(awayMissionMocks.subscribe).toHaveBeenCalledWith('s1', 'u1', expect.any(Function));
  });
  await user.click(screen.getByRole('link', { name: /return to station catalog/i }));
  expect(screen.getByText('Station catalog')).toBeInTheDocument();
});

it('keeps Gorgoneion mission support out of the brief until its Captain is active and connected', () => {
  setGorgMissionRouteFixture({ phase: 'casting', connection: 'idle' });
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/console" element={<p>Station catalog</p>} />
      </Routes>
    </MemoryRouter>,
    { wrapper: MissionSupportCommands },
  );

  expect(screen.getByRole('heading', { name: 'Gorgoneion Captain' })).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Gorgoneion Captain workspace' })).not.toBeInTheDocument();
  expect(missionSupportReads()).toEqual([]);
});

it('loads the private Gorgoneion projection for the active connected current Captain', async () => {
  setGorgMissionRouteFixture();
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/console" element={<p>Station catalog</p>} />
      </Routes>
    </MemoryRouter>,
    { wrapper: MissionSupportCommands },
  );

  const support = await screen.findByRole('region', { name: 'Gorgoneion mission support' });
  expect(support).toBeVisible();
  await waitFor(() => expect(missionSupportReads()).toEqual([
    { callable: 'getGorgoneionMissionSupportProjection', payload: { sessionId: 's1' } },
  ]));
  expect(within(support).getByRole('group', { name: 'Card 1 — Queen of clubs' })).toBeVisible();
});

it('does not read the private Gorgoneion projection for an unrelated active role', () => {
  setGorgMissionRouteFixture({ currentCaptain: false });
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/console" element={<p>Station catalog</p>} />
      </Routes>
    </MemoryRouter>,
    { wrapper: MissionSupportCommands },
  );

  expect(screen.getByRole('heading', { name: 'Admiral' })).toBeVisible();
  expect(missionSupportReads()).toEqual([]);
});

it('teaches source-backed session ground rules and the core cycle loop from the assigned brief', () => {
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/console" element={<p>Station catalog</p>} />
      </Routes>
    </MemoryRouter>,
  );

  const groundRules = screen.getByRole('region', { name: 'Session ground rules' });
  expect(groundRules).toHaveTextContent('Wolf agents are humans, just like the other survivors.');
  expect(groundRules).toHaveTextContent(
    'Keep your own role and loyalty information private. Do not show another player your brief or read theirs.',
  );
  expect(groundRules).toHaveTextContent(
    'Do not use phones to message other players during play. Do not photograph game components to share with other players.',
  );
  expect(groundRules).toHaveTextContent(
    'Resources are tracked with tokens or resource sheets: strytium ore, strytium fuel, food, water, and material.',
  );
  expect(groundRules).toHaveTextContent(
    'Continue to follow the Code of Conduct acknowledged at session entry.',
  );
  expect(groundRules).not.toHaveTextContent('Be bold. Remember the human on the other side.');

  const loop = screen.getByRole('region', { name: 'Core game loop' });
  expect(loop).toHaveTextContent('Team Phase');
  expect(loop).toHaveTextContent('Stay at your ship’s console and run its maintenance cycle.');
  expect(loop).toHaveTextContent('armed players go to the Battle Table');
  expect(loop).toHaveTextContent('Coordination Phase');
  expect(loop).toHaveTextContent('pursuit reaches 10');
  expect(loop).toHaveTextContent('announce the jump');
  expect(loop).toHaveTextContent('dock with the nearest ship');
  expect(loop).toHaveTextContent('Mission Leader');
});

it('opens the assigned console from the brief as the first production route', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/roles" element={<p>Role selection</p>} />
        <Route
          path="/ships/:shipId/roles/:roleId"
          element={<p>Assigned console route</p>}
        />
      </Routes>
    </MemoryRouter>,
  );

  await user.click(screen.getByRole('button', { name: 'Open assigned console' }));
  expect(screen.getByText('Assigned console route')).toBeInTheDocument();
});

it('renders Voyage 33-0 support as a private role section when admitted', () => {
  useSessionStore.getState().setRoleBrief({
    ...useSessionStore.getState().roleBrief!,
    voyage33Motivation: 'Support Voyage 33-0\'s survivors privately.',
  });
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/roles" element={<p>Role selection</p>} />
      </Routes>
    </MemoryRouter>,
  );

  const section = screen.getByRole('region', { name: 'Voyage 33-0 support' });
  expect(section).toHaveTextContent('Private arrival priority');
  expect(section).toHaveTextContent('Support Voyage 33-0\'s survivors privately.');
});

it('renders a facilitator-labeled Universal Arbour call only on the private brief', () => {
  useSessionStore.getState().setPrivateLoyalty({ kind: 'universal-arbour', suspicion: 10 });
  useSessionStore.getState().setArbourVision({
    sessionId: 's1', recipientUid: 'u1', revision: 1, kind: 'danger',
    text: 'There is danger at the outer relay.', label: 'FACILITATOR CALL',
  });
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/roles" element={<p>Role selection</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByText('FACILITATOR CALL')).toBeVisible();
  expect(screen.getByRole('heading', { name: /Universal Arbour vision/i })).toBeVisible();
  expect(screen.getByRole('region', { name: 'Universal Arbour vision // danger' })).toHaveTextContent(
    'There is danger at the outer relay.',
  );
});

it('traps focus in a current facilitator call and restores the review control on dismissal', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setPrivateLoyalty({ kind: 'universal-arbour', suspicion: 10 });
  useSessionStore.getState().setArbourVision({
    sessionId: 's1', recipientUid: 'u1', revision: 1, kind: 'danger',
    text: 'There is danger at the outer relay.', label: 'FACILITATOR CALL',
  });
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/roles" element={<p>Role selection</p>} />
      </Routes>
    </MemoryRouter>,
  );

  const dialog = screen.getByRole('dialog', { name: 'Facilitator call' });
  expect(dialog).toHaveAccessibleDescription(/current player identity/i);
  expect(dialog).toHaveTextContent('There is danger at the outer relay.');
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Facilitator call' }));
  await user.tab();
  const close = screen.getByRole('button', { name: 'Continue' });
  expect(document.activeElement).toBe(close);
  await user.keyboard('{Escape}');

  expect(screen.queryByRole('dialog', { name: 'Facilitator call' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Review facilitator call' })).toHaveFocus();
});

it('withholds facilitator content when its session or selected recipient does not match', () => {
  useSessionStore.getState().setArbourVision({
    sessionId: 'other-session', recipientUid: 'u1', revision: 1, kind: 'danger',
    text: 'Private danger detail.', label: 'FACILITATOR CALL',
  });
  useSessionStore.getState().setFacilitatorRuleCall({
    sessionId: 's1', callId: 'call-wrong-reader', revision: 1,
    ambiguity: 'Private question.', source: 'Private source', decision: 'Private decision.',
    audience: 'selected-player', recipientUid: 'another-player', label: 'FACILITATOR RULE CALL',
  });
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/roles" element={<p>Role selection</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.queryByRole('dialog', { name: 'Facilitator call' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Review facilitator call' })).not.toBeInTheDocument();
  expect(screen.queryByText('Private danger detail.')).not.toBeInTheDocument();
  expect(screen.queryByText('Private question.')).not.toBeInTheDocument();
  expect(screen.queryByText('Private decision.')).not.toBeInTheDocument();
});

it('renders a selected facilitator rule call with durable source and decision fields', () => {
  useSessionStore.getState().setFacilitatorRuleCall({
    sessionId: 's1', callId: 'call-1', revision: 1,
    ambiguity: 'Does docking happen before movement?',
    source: 'Facilitator reference',
    decision: 'Use the printed docking state for this turn.',
    audience: 'selected-player', recipientUid: 'u1',
    actorUid: 'gm1', createdAt: '2026-01-01T00:00:00.000Z',
    label: 'FACILITATOR RULE CALL',
  });
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/roles" element={<p>Role selection</p>} />
      </Routes>
    </MemoryRouter>,
  );

  const call = screen.getByRole('region', { name: 'Facilitator rule call' });
  expect(call).toHaveTextContent('Does docking happen before movement?');
  expect(call).toHaveTextContent('Facilitator reference');
  expect(call).toHaveTextContent('Use the printed docking state for this turn.');
  expect(call).toHaveTextContent('Decision source // Facilitator reference');
  expect(call).toHaveTextContent('Decision actor // facilitator identity withheld');
  expect(call).toHaveTextContent('Decision time //');
  expect(call).not.toHaveTextContent('gm1');
});

it('labels a selected rule call with unknown time when its private projection omits server metadata', () => {
  useSessionStore.getState().setFacilitatorRuleCall({
    sessionId: 's1', callId: 'call-2', revision: 1,
    ambiguity: 'Which route applies?', source: 'Facilitator reference', decision: 'Use the printed route.',
    audience: 'selected-player', recipientUid: 'u1', label: 'FACILITATOR RULE CALL',
  });
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/roles" element={<p>Role selection</p>} />
      </Routes>
    </MemoryRouter>,
  );

  const call = screen.getByRole('region', { name: 'Facilitator rule call' });
  expect(call).toHaveTextContent('Decision actor // facilitator identity withheld');
  expect(call).toHaveTextContent('Decision time // unavailable in this projection');
});

it('returns to role selection when the local assignment no longer matches', () => {
  useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, assignedRoleId: null });
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/console" element={<p>Station catalog</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByText('Station catalog')).toBeInTheDocument();
});

it('does not render a brief assigned to another player', () => {
  useSessionStore.getState().setRoleBrief({
    ...useSessionStore.getState().roleBrief!,
    assignmentUid: 'other-player',
  });
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/console" element={<p>Station catalog</p>} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByText('Station catalog')).toBeInTheDocument();
});

it('keeps the private route without old content while the same identity rehydrates its brief', () => {
  const current = useSessionStore.getState();
  const brief = current.roleBrief!;
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/console" element={<p>Station catalog</p>} />
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByRole('heading', { name: 'Admiral' })).toBeVisible();
  act(() => current.setIdentity(current.session!, current.me!));
  expect(useSessionStore.getState().roleBrief).toBeNull();
  expect(screen.queryByText('Coordinate the fleet.')).not.toBeInTheDocument();
  expect(screen.getByText('Waiting for the current private briefing…')).toBeVisible();
  expect(screen.queryByText('Station catalog')).not.toBeInTheDocument();
  act(() => useSessionStore.getState().setRoleBrief(brief));
  expect(screen.getByRole('heading', { name: 'Admiral' })).toBeVisible();
});

it('leaves a pending brief route when the current subscription confirms an absent private document', () => {
  const current = useSessionStore.getState();
  current.setIdentity(current.session!, current.me!);
  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/console" element={<p>Station catalog</p>} />
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByText('Waiting for the current private briefing…')).toBeVisible();
  act(() => useSessionStore.getState().setRoleBrief(null));
  expect(screen.getByText('Station catalog')).toBeInTheDocument();
  expect(screen.queryByText('Coordinate the fleet.')).not.toBeInTheDocument();
});

it.each(['role-revoked', 'session-mismatch', 'awaiting-re-role'] as const)(
  'does not wait for a private brief after %s', (change) => {
    const current = useSessionStore.getState();
    current.setIdentity(current.session!, {
      ...current.me!,
      ...(change === 'role-revoked' ? { assignedRoleId: null } : {}),
      ...(change === 'session-mismatch' ? { sessionId: 'another-session' } : {}),
      ...(change === 'awaiting-re-role' ? { replacementStatus: 'awaiting-re-role' as const } : {}),
    });
    render(
      <MemoryRouter initialEntries={['/brief']}>
        <Routes>
          <Route path="/brief" element={<RoleBrief />} />
          <Route path="/console" element={<p>Station catalog</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText('Station catalog')).toBeInTheDocument();
    expect(screen.queryByText('Coordinate the fleet.')).not.toBeInTheDocument();
  },
);

it('states the Warrior Salvage Drones trigger while the damage ledger is unavailable', () => {
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!,
    assignedRoleId: null,
    replacementRoleId: 'warrior-captain',
  });
  useSessionStore.getState().setRoleBrief({
    ...useSessionStore.getState().roleBrief!,
    roleId: 'warrior-captain',
    roleName: 'Warrior Captain',
    vesselName: 'RSS Warrior',
  });

  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/roles" element={<p>Role selection</p>} />
      </Routes>
    </MemoryRouter>,
  );

  const workspace = screen.getByRole('region', { name: 'Warrior Captain workspace' });
  expect(within(workspace).getByRole('heading', { name: 'Salvage Drones' })).toBeVisible();
  expect(within(workspace).getByText(/after an attack, when charged, roll once for each damage/i)).toBeVisible();
  expect(within(workspace).getByText(/attack damage tracking and salvage rolls are not available yet/i)).toBeVisible();
  expect(screen.queryByRole('button', { name: /roll|salvage|award/i })).not.toBeInTheDocument();
});

it('exposes the charged Vulcan Additional Labour flow on the private role brief', async () => {
  const user = userEvent.setup();
  useSessionStore.getState().setIdentity(
    {
      id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'gm1', currentTurn: 1,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      activeVesselIds: ['aegis', 'dione', 'refinery-124'],
      turnPhase: {
        turn: 1, teamPhaseEndsAt: '2099-09-12T17:00:00.000Z', openAirspaceEndsAt: '2099-09-12T18:00:00.000Z',
        airspace: { state: 'lifted', tickerActive: true, pressAccess: false },
      },
      smallShipStates: {
        vulcan: {
          id: 'vulcan', hostShipId: 'aegis', dockingRevision: 1, population: 15_000, unrest: 0,
          cycle: { step: 5, revision: 3, turn: 1, results: {}, charges: ['additional-labour-1', 'additional-labour-2'] },
        },
      },
      maintenanceCycles: {
        dione: { step: 0, revision: 0, results: {}, charges: [], refuelled: [] },
        'refinery-124': { step: 0, revision: 2, results: {}, charges: [], refuelled: [] },
      },
      shipDamage: {
        dione: { damagedSystemIds: [], destroyed: false },
        'refinery-124': { damagedSystemIds: [], destroyed: false },
      },
      shipResources: {
        'refinery-124': { ore: 12, fuel: 5, food: 9, water: 4, materials: 0, securityTeams: 6 },
      },
      shipUpgrades: { 'refinery-124': ['fuel-refinery-ii'] },
    },
    {
      uid: 'u1', sessionId: 's1', displayName: 'Player', role: 'player', seatId: null,
      assignedRoleId: null, replacementRoleId: 'vulcan-captain', joinedAt: '2026-01-01T00:00:00.000Z',
    },
  );
  useSessionStore.getState().setRoleBrief({
    assignmentUid: 'u1', roleId: 'vulcan-captain', roleName: 'Vulcan Captain', vesselName: 'Vulcan',
    text: 'Manage the Vulcan.', commonRules: 'Keep this brief private.', setupRevision: 1,
  });

  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  const transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'committed', ...payload,
    message: 'Hydroponics: spent 1 water, generated 3 food.' }));

  render(
    <CommandClientContext.Provider value={createCommandClient(transport)}>
      <MemoryRouter initialEntries={['/brief']}>
        <Routes>
          <Route path="/brief" element={<RoleBrief />} />
          <Route path="/roles" element={<p>Role selection</p>} />
        </Routes>
      </MemoryRouter>
    </CommandClientContext.Provider>,
  );

  const workspace = screen.getByRole('region', { name: 'Vulcan Captain workspace' });
  expect(within(workspace).getByRole('heading', { name: 'Additional Labour' })).toBeVisible();
  expect(within(workspace).getByText(/roll two dice at Medium range and two at Short range/i)).toBeVisible();
  expect(within(workspace).getByLabelText('Additional Labour procedure')).toHaveTextContent('Charged');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target ship' }), 'dione');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target console' }), 'hydroponics');
  await user.click(screen.getByRole('button', { name: /use additional labour/i }));
  expect(transport.calls).toEqual([{ callable: 'runVulcanAdditionalLabour', payload: {
    sessionId: 's1', requestId: expect.any(String), sourceConsoleId: 'additional-labour-1', targetShipId: 'dione',
    targetConsoleId: 'hydroponics', expectedRevision: 3, targetExpectedRevision: 0,
  } }]);
  expect(await screen.findByText(/Hydroponics: spent 1 water/i)).toBeVisible();
  expect(screen.getByText(/If another action changes the session first, refresh before trying again/i)).toBeVisible();
  expect(screen.getByRole('link', { name: /return to station catalog/i })).toBeVisible();

  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target ship' }), 'refinery-124');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Additional Labour target console' }), 'fuel-refinery-ii');
  const ore = screen.getByRole('spinbutton', { name: 'Additional Labour ore to refine' });
  expect(ore).toHaveAttribute('max', '15');
  await user.clear(ore);
  await user.type(ore, '12');
  await user.click(screen.getByRole('button', { name: /use additional labour/i }));
  await waitFor(() => expect(transport.calls.at(-1)).toEqual({ callable: 'runVulcanAdditionalLabour', payload: {
    sessionId: 's1', requestId: expect.any(String), sourceConsoleId: 'additional-labour-1',
    targetShipId: 'refinery-124', targetConsoleId: 'fuel-refinery-ii', expectedRevision: 3,
    targetExpectedRevision: 2, productionOreAmount: 12,
  } }));
});

it('keeps Vulcan Additional Labour guidance readable and outcome-focused', () => {
  const stylesheet = readFileSync('src/index.css', 'utf8');

  expect(stylesheet).toMatch(/\.vulcan-labour-panel p\s*\{\s*font-size:\s*0\.875rem;/);
  expect(stylesheet).not.toContain('server checks current revisions before writing');
});

it.each([
  ['gorgoneion-captain', 'Gorgoneion', 'Mission Support', 'Bulk Haulage'],
  ['capybara-small-captain', 'Capybara', 'Bulk Haulage', 'Mission Support'],
  ['warrior-captain', 'Warrior', 'Reclamator', 'Force Field Projector'],
  ['vulcan-captain', 'Vulcan', 'Laser Cannon', 'Salvage Drones'],
] as const)('isolates the %s workspace to its selected vessel', async (roleId, vesselName, ownAction, foreignAction) => {
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, assignedRoleId: null, replacementRoleId: roleId,
  });
  useSessionStore.getState().setRoleBrief({
    ...useSessionStore.getState().roleBrief!, roleId, roleName: `${vesselName} Captain`, vesselName,
  });
  if (roleId === 'gorgoneion-captain') setGorgMissionRouteFixture({ freshness: 'cache' });

  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/roles" element={<p>Role selection</p>} />
      </Routes>
    </MemoryRouter>,
  );

  const workspace = screen.getByRole('region', { name: `${vesselName} Captain workspace` });
  expect(within(workspace).getByRole('heading', { name: ownAction })).toBeVisible();
  expect(within(workspace).queryByRole('heading', { name: foreignAction })).not.toBeInTheDocument();
  if (roleId === 'capybara-small-captain') {
    expect(within(workspace).getByRole('region', { name: 'Cargo Transfer' })).toBeVisible();
    expect(within(workspace).getByRole('button', { name: 'Transfer cargo' })).toBeDisabled();
  }
  if (roleId === 'gorgoneion-captain') {
    const repair = await within(workspace).findByRole('region', { name: 'Gorgoneion Repair Drones' });
    expect(within(repair).getByRole('combobox', { name: 'Gorgoneion repair console' })).toBeVisible();
    expect(within(repair).getByRole('button', { name: 'Repair one console' })).toBeDisabled();
    const missionSupport = await within(workspace).findByRole('region', { name: 'Gorgoneion mission support' });
    expect(within(missionSupport).getByRole('button', { name: 'Apply deck support' })).toBeDisabled();
  }
  if (roleId !== 'gorgoneion-captain') {
    expect(within(workspace).queryByRole('region', { name: 'Gorgoneion mission support' })).not.toBeInTheDocument();
  }
  if (roleId === 'warrior-captain') {
    const repair = await within(workspace).findByRole('region', { name: 'Warrior Repair Drones' });
    expect(within(repair).getByRole('group', { name: 'Choose one or two damaged host consoles' })).toBeVisible();
    expect(within(repair).getByRole('button', { name: 'Repair selected consoles' })).toBeDisabled();
  }
});

it('withholds base Capybara procedures when the session selects the expansion Capybara', () => {
  useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!, expansion: 'capybara', capybaraEnabled: true,
  });
  useSessionStore.getState().setMe({
    ...useSessionStore.getState().me!, assignedRoleId: null, replacementRoleId: 'capybara-small-captain',
  });
  useSessionStore.getState().setRoleBrief({
    ...useSessionStore.getState().roleBrief!, roleId: 'capybara-small-captain', roleName: 'Capybara Captain', vesselName: 'Capybara',
  });

  render(
    <MemoryRouter initialEntries={['/brief']}>
      <Routes>
        <Route path="/brief" element={<RoleBrief />} />
        <Route path="/roles" element={<p>Role selection</p>} />
      </Routes>
    </MemoryRouter>,
  );

  const workspace = screen.getByRole('region', { name: 'Capybara Captain workspace' });
  expect(within(workspace).getByRole('alert')).toHaveTextContent(/different Capybara mode/i);
  expect(within(workspace).queryByRole('heading', { name: 'Cargo Transfer' })).not.toBeInTheDocument();
});

it('keeps extra-ship workspace copy console-styled and readable at phone size', () => {
  const stylesheet = readFileSync('src/index.css', 'utf8');

  expect(stylesheet).toMatch(/\.extra-ship-workspace\s*\{[^}]*font-family:\s*var\(--cic-mono\)/s);
  expect(stylesheet).toMatch(/\.extra-ship-workspace__actions p\s*\{[^}]*font-size:\s*1rem/s);
  expect(stylesheet).toMatch(/grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(min\(100%,\s*10rem\),\s*1fr\)\)/);
  expect(stylesheet).toMatch(/\.gorgoneion-repair-drones\s*\{[^}]*min-width:\s*0/);
  expect(stylesheet).toMatch(/\.base-capybara-cargo__inventory\s*\{[^}]*auto-fit/s);
  expect(stylesheet).toMatch(/\.base-capybara-cargo \.cic-action-button\s*\{[^}]*min-height:\s*44px/s);
  expect(stylesheet).toMatch(/\.gorgoneion-repair-drones \.maintenance-controls select\s*\{[^}]*max-width:\s*100%/);
  expect(stylesheet).toMatch(/\.base-capybara-cargo__inventory\s*\{[^}]*auto-fit/s);
  expect(stylesheet).toMatch(/\.base-capybara-cargo \.cic-action-button\s*\{[^}]*min-height:\s*44px/s);
});
