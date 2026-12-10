import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import FleetSystemsWorkspace from './FleetSystemsWorkspace';
import FleetConsoleWorkspace from './FleetConsoleWorkspace';
import { SHIPS } from '@/data/ships';
import type { ShipConsoleProjection } from '@/lib/shipStateProjection';
import { useSessionStore } from '@/store/useSessionStore';

const renderWorkspace = (children: ReactNode) => render(<MemoryRouter>{children}</MemoryRouter>);

describe('fleet system reference workspaces', () => {
  it('adds live C&C to the Executive Officer console while retaining its systems and maintenance shell', () => {
    const ship = SHIPS.find(candidate => candidate.id === 'aegis')!;
    const role = ship.roles.find(candidate => candidate.id === 'executive-officer')!;
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(
      { id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'gm1', createdAt: '', updatedAt: '' },
      { uid: 'xo1', sessionId: 's1', displayName: 'Executive Officer', role: 'player', seatId: null,
        assignedRoleId: 'executive-officer', activeConsoleRoleId: 'executive-officer', fleetGroupId: 'fleet-1', connected: true, joinedAt: '' },
    );
    useSessionStore.getState().setConnection('offline');

    renderWorkspace(<FleetConsoleWorkspace ship={ship} role={role} fuel={3} galacticCoordinate="0000" />);

    expect(screen.getByRole('heading', { name: 'Role procedures' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Command and Control' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /redirect selected ship/i })).not.toBeInTheDocument();
    expect(screen.getByText(/reconnect to the live executive officer authority/i)).toBeVisible();
    expect(screen.getByRole('article', { name: /fighter bay alpha system/i })).toBeVisible();
    expect(screen.getByRole('link', { name: /open pallas shuttle console/i })).toBeVisible();
  });

  it('uses the selected vessel projection instead of legacy cross-session props', () => {
    const ship = SHIPS.find(candidate => candidate.id === 'dione')!;
    const role = ship.roles[0]!;
    const shipState: ShipConsoleProjection = {
      shipId: ship.id,
      currentTurn: 4,
      galacticCoordinate: '5143',
      resources: { ore: 0, fuel: 11, food: 13, water: 14, materials: 0, securityTeams: 2 },
      unrest: 0,
      navigationLogs: { [ship.id]: [] },
      upgrades: [],
      consoleLocked: false,
    };

    renderWorkspace(<FleetConsoleWorkspace
      ship={ship}
      role={role}
      fuel={0}
      galacticCoordinate="0000"
      damage={{ damagedSystemIds: ['reactor'], destroyed: true }}
      navigationLogs={{ aegis: [{
        id: 'event:foreign', shipId: 'aegis', type: 'self-jump', origin: '0000', destination: '0102',
        occurredAt: '2026-09-12T00:00:00.000Z', stardate: '001.000000',
      }] }}
      shipState={shipState}
    />);

    const workspace = screen.getByRole('region', { name: 'Dione Captain console' });
    expect(workspace).toHaveTextContent(/galactic coordinates.*5143/i);
    expect(workspace).toHaveTextContent(/fuel in stores.*11/i);
    expect(workspace).toHaveTextContent(/damage state.*0 systems/i);
    expect(workspace).not.toHaveTextContent('0102');
  });

  it.each(SHIPS.flatMap(ship => ship.roles.map(role => ({ ship, role }))))(
    'gives $role.id complete command references without gameplay mutations', async ({ ship, role }) => {
      renderWorkspace(<FleetConsoleWorkspace ship={ship} role={role} fuel={7} galacticCoordinate="0102" />);
      expect(screen.queryByText('Scaffold ready')).not.toBeInTheDocument();
      // #645: a role whose printed name already carries its ship ("Capybara Captain") names the ship once.
      const shipRole = role.name.startsWith(`${ship.name} `) ? role.name : `${ship.name} ${role.name}`;
      const workspace = screen.getByRole('region', {
        name: `${shipRole} console`,
      });
      expect(workspace).toBeInTheDocument();
      expect(workspace).toHaveTextContent(`${ship.name} command console // ${role.name}`);
      expect(workspace).toHaveTextContent(/galactic coordinates.*0102/i);
      expect(workspace).toHaveTextContent(/fuel in stores.*7/i);
      expect(workspace).toHaveTextContent(/reactor capacity.*consoles/i);
      expect(workspace).toHaveTextContent(/damage state.*0 systems/i);
      expect(workspace).toHaveTextContent(/jump requirement.*short.*medium.*long/i);
      expect(workspace).toHaveTextContent(
        /jump costs use the printed ship requirements.*charge and damage are shown in ship state/i,
      );
      expect(screen.getByRole('navigation', {
        name: `${shipRole} console pages`,
      })).toBeInTheDocument();
      if (role.id === 'admiral') {
        expect(screen.getByRole('heading', { name: 'Maintenance cycle' })).toBeVisible();
        await userEvent.click(screen.getByRole('button', { name: 'Operations reference' }));
        const reference = screen.getByRole('complementary', { name: `${ship.name} maintenance reference` });
        expect(reference).toHaveTextContent(/sequence.*1 storage.*7 shuttle bay omega/i);
        expect(reference).toHaveTextContent(/rations.*food 0 \/ 3 \/ 5 \/ 8.*water 0 \/ 2 \/ 3 \/ 6/i);
        expect(reference).toHaveTextContent(/fuel expiry.*shuttle fuel.*next cycle/i);
        return;
      }
      if (role.id === 'wing-commander') {
        const pages = screen.getAllByRole('button');
        expect(pages.length).toBeGreaterThanOrEqual(2);
        await userEvent.click(pages[1]!);
        expect(pages[1]).toHaveAttribute('aria-pressed', 'true');
        return;
      }
      expect(screen.getByRole('heading', { name: 'Role procedures' })).toBeVisible();
    },
  );
  it('shows the expansion production rules for the recycler', () => {
    const ship = SHIPS.find(s => s.id === 'capybara')!;
    renderWorkspace(<FleetConsoleWorkspace ship={ship} role={ship.roles[1]} fuel={3} galacticCoordinate="0101" />);
    expect(screen.getByRole('heading', { name: 'Scrap Refinery' })).toBeInTheDocument();
    expect(screen.getByText(/convert 1 scrap into 3 materials/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /open boa shuttle console/i }))
      .toHaveAttribute('href', '/shuttles/boa');
    expect(screen.queryByRole('link', { name: /open macaw shuttle console/i })).not.toBeInTheDocument();
  });

  it('keeps the expansion Captain on Macaw supply and repair work without Boa access', () => {
    const ship = SHIPS.find(s => s.id === 'capybara')!;
    renderWorkspace(<FleetConsoleWorkspace ship={ship} role={ship.roles[0]} fuel={3} galacticCoordinate="0101" />);

    const macaw = screen.getByRole('link', { name: /open macaw shuttle console/i }).closest('article');
    expect(macaw).toHaveTextContent(/salvage shuttle.*repairs or salvages consoles with scrap/i);
    expect(screen.getByRole('link', { name: /open macaw shuttle console/i }))
      .toHaveAttribute('href', '/shuttles/macaw');
    expect(screen.queryByRole('link', { name: /open boa shuttle console/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Scrap allocation' })).not.toBeInTheDocument();
  });

  it('renders the expansion Capybara identity from its full-ship definition', () => {
    const ship = SHIPS.find(candidate => candidate.id === 'capybara')!;
    expect(ship.printedStatistics).toMatchObject({
      population: 20_000,
      reactorCapacity: 3,
      jumpCosts: { short: 3, medium: 6, long: 12 },
      maintenanceSteps: [1, 2, 3, 4, 5, 6],
    });
    expect(ship.maintenance).toEqual({
      reactor: 3,
      jump: [3, 6, 12],
      food: [0, 3, 7, 11],
      water: [0, 2, 5, 8],
    });

    const role = ship.roles[0]!;
    renderWorkspace(<FleetSystemsWorkspace ship={ship} role={role} fuel={3} galacticCoordinate="0000" />);

    const table = screen.getByRole('table', { name: 'Capybara active ration schedule' });
    expect(within(table).getByRole('row', { name: /Food/ })).toHaveTextContent(/Food.*0.*3.*7.*11/);
    expect(within(table).getByRole('row', { name: /Water/ })).toHaveTextContent(/Water.*0.*2.*5.*8/);
    expect(screen.getByText(/Jump requirement/i)).toHaveTextContent(/Short.*3.*Medium.*6.*Long.*12/i);
    expect(screen.getByRole('list', { name: 'Capybara maintenance sequence' }).children).toHaveLength(6);
  });

  it('shows Capybara replacement rations from the live population band', () => {
    const ship = SHIPS.find(candidate => candidate.id === 'capybara')!;
    const shipState: ShipConsoleProjection = {
      shipId: 'capybara', galacticCoordinate: '0000', population: 15_000, unrest: 0,
      navigationLogs: { capybara: [] }, upgrades: [], consoleLocked: false,
    };
    renderWorkspace(<FleetSystemsWorkspace ship={ship} role={ship.roles[0]!} fuel={3}
      galacticCoordinate="0000" shipState={shipState} />);

    const table = screen.getByRole('table', { name: 'Capybara active ration schedule' });
    expect(within(table).getByRole('row', { name: /Food/ })).toHaveTextContent(/Food.*0.*3.*6.*10/);
    expect(within(table).getByRole('row', { name: /Water/ })).toHaveTextContent(/Water.*0.*2.*4.*7/);
    expect(screen.getByText('Active replacement schedule // 5001-15000 survivors.')).toBeVisible();
  });

  it('keeps the Capybara console rendered when survivor state is off the printed track', () => {
    const ship = SHIPS.find(candidate => candidate.id === 'capybara')!;
    const shipState: ShipConsoleProjection = {
      shipId: 'capybara', galacticCoordinate: '0000', population: 20_001, unrest: 0,
      navigationLogs: { capybara: [] }, upgrades: [], consoleLocked: false,
    };
    renderWorkspace(<FleetSystemsWorkspace ship={ship} role={ship.roles[0]!} fuel={3}
      galacticCoordinate="0000" shipState={shipState} />);

    expect(screen.getByRole('region', { name: 'Capybara Captain console' })).toBeVisible();
    expect(screen.getByText(/ration schedule unavailable.*off the printed track/i)).toBeVisible();
  });

  // #645 round 4: a printed role name that already carries its ship ("Capybara Captain") names the ship once.
  it('names the Capybara console and its role procedures with the ship once', () => {
    const ship = SHIPS.find(candidate => candidate.id === 'capybara')!;
    const shipState: ShipConsoleProjection = {
      shipId: 'capybara', galacticCoordinate: '0000', population: 20_000, unrest: 0,
      navigationLogs: { capybara: [] }, upgrades: [], consoleLocked: false,
    };
    const recycler = ship.roles.find(role => role.id === 'capybara-recycler')!;
    renderWorkspace(<FleetSystemsWorkspace ship={ship} role={recycler} fuel={3}
      galacticCoordinate="0000" shipState={shipState} />);

    expect(screen.getByRole('region', { name: 'Capybara Recycler console' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'Capybara Recycler role procedures' })).toBeVisible();
    expect(screen.queryByRole('region', { name: /Capybara Capybara/ })).toBeNull();
  });

  it('links each role to the real shuttlecraft assigned on its printed sheet', () => {
    const ship = SHIPS.find((candidate) => candidate.id === 'dione')!;
    const role = ship.roles.find((candidate) => candidate.id === 'dione-engineer')!;
    renderWorkspace(<FleetConsoleWorkspace ship={ship} role={role} fuel={3} galacticCoordinate="0101" />);

    expect(screen.getByRole('link', { name: /open philia shuttle console/i }))
      .toHaveAttribute('href', '/shuttles/philia');
    expect(screen.getByRole('link', { name: /open maliades shuttle console/i }))
      .toHaveAttribute('href', '/shuttles/maliades');
  });

  it('lets the Quellon Explorer plan a route using only currently known chart coordinates', async () => {
    const user = userEvent.setup();
    const ship = SHIPS.find(candidate => candidate.id === 'quellon')!;
    const role = ship.roles.find(candidate => candidate.id === 'quellon-explorer')!;

    renderWorkspace(<FleetSystemsWorkspace
      ship={ship}
      role={role}
      fuel={5}
      galacticCoordinate="0000"
      knownCoordinates={['0000', '5143', '1413', '9997']}
      knownSystems={{
        'system-01': '0000',
        'system-02': '5143',
        'system-03': '1413',
        'system-04': '9997',
      }}
    />);

    await user.click(screen.getByRole('button', { name: 'Navigation' }));

    const planner = screen.getByRole('region', { name: 'Explorer route planner' });
    const destination = within(planner).getByRole('combobox', { name: 'Known route destination' });
    expect([...destination.querySelectorAll('option')].map(option => option.value)).toEqual([
      '', '1413', '5143', '9997',
    ]);

    await user.selectOptions(destination, '9997');

    expect(planner).toHaveTextContent('Planned route // 0000 → 5143 → 9997');
    expect(planner).toHaveTextContent('2 jumps');
    expect(planner).not.toHaveTextContent('6837');
    expect(planner).toHaveTextContent(/planning only.*movement remains with the ship's jump drive/i);
  });

  it('routes the Dione President to the bounded action workspace', () => {
    const ship = SHIPS.find((candidate) => candidate.id === 'dione')!;
    const role = ship.roles.find((candidate) => candidate.id === 'dione-president')!;
    renderWorkspace(<FleetConsoleWorkspace ship={ship} role={role} fuel={3}
      galacticCoordinate="0101" writable />);

    expect(screen.getByRole('region', { name: 'President workspace' })).toBeVisible();
    expect(screen.getByLabelText('Action family')).toHaveTextContent(
      'Fleet policyCrisis decisionPolitical capitalPresidential addressPresidential visitElection action',
    );
  });

  it('renders the PDF wing registration separately from the Colonel’s shuttlecraft', () => {
    const ship = SHIPS.find((candidate) => candidate.id === 'refinery-124')!;
    const role = ship.roles.find((candidate) => candidate.id === 'refinery-124-pdf-colonel')!;
    renderWorkspace(<FleetConsoleWorkspace ship={ship} role={role} fuel={3} galacticCoordinate="0408" />);

    const wing = screen.getByRole('region', { name: 'PDF Escort Fighter Wing' });
    expect(within(wing).getAllByRole('heading', { name: 'PDF Escort Fighter Wing' })).toHaveLength(2);
    expect(wing).toHaveTextContent(/owner.*Refinery 124 P\.D\.F\. Colonel/i);
    expect(wing).toHaveTextContent(/fighter cap.*up to 4 fighters.*PDF wing cap/i);
    expect(wing).toHaveTextContent(/away mission reference.*fuel-free participation.*\+2 search & rescue.*\+1 salvage.*server applies.*participant contributes/i);
    expect(wing).toHaveTextContent(/combat launch.*fighter bay.*charged and undamaged.*wolf attack/i);
    expect(wing).toHaveTextContent(/target number.*±1.*damage on 5+.*one die per fighter.*damage on 3+.*1 or 2 rolled destroys one fighter/i);
    expect(screen.getByRole('link', { name: /open chepu shuttle console/i }))
      .toHaveAttribute('href', '/shuttles/chepu');
  });
});

it.each(SHIPS.filter(ship => ship.maintenance))('keeps the complete $name maintenance reference together', async (ship) => {
  const role = ship.roles[0];
  if (!role) throw new Error('Expected a ship role');
  renderWorkspace(<FleetSystemsWorkspace ship={ship} role={role} fuel={3} galacticCoordinate="0000" />);
  expect(screen.getByRole('heading', { name: 'Maintenance cycle' })).toBeVisible();
  expect(screen.getByRole('list', { name: `${ship.name} maintenance sequence` })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Storage' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Role procedures' })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Operations reference' }));
  const reference = screen.getByRole('complementary', { name: `${ship.name} maintenance reference` });
  expect(reference).toHaveTextContent(/sequence.*1 storage.*6 shuttle bay/i);
  expect(reference).toHaveTextContent(new RegExp(
    `Rations.*Food ${ship.maintenance!.food.join(' / ')}.*Water ${ship.maintenance!.water.join(' / ')}`,
    'i',
  ));
  expect(reference).toHaveTextContent(/unrest.*step 3.*damage.*step 4.*charging.*step 5.*fuel expiry.*next cycle/i);

  const jump = within(screen.getByRole('article', { name: 'Jump Drive system // operational' }));
  const baseline = jump.getByText(/charged:|airspace open|short \/\//i, { selector: 'p' });
  const damagedFailure = jump.getByText(
    'If the Jump Drive is damaged, a jump fails on a roll of 1–3.', { selector: 'p' },
  );
  const condition = jump.getByText('Condition', { selector: 'dt' });

  expect(jump.queryByText('Normal', { selector: 'dt' })).not.toBeInTheDocument();
  expect(baseline.compareDocumentPosition(damagedFailure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(damagedFailure.compareDocumentPosition(condition) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  const steps = screen.getByRole('list', { name: `${ship.name} maintenance sequence` });
  const entries = Array.from(steps.children);
  expect(entries).toHaveLength(6);
  expect(entries[0]).toContainElement(screen.getByRole('heading', { name: 'Storage' }));
  expect(entries[1]).toContainElement(screen.getByRole('table', {
    name: `${ship.name} ${ship.id === 'capybara' ? 'active' : 'initial'} ration schedule`,
  }));
  expect(entries[4]).toContainElement(screen.getByRole('heading', { name: 'Reactor' }));
  expect(entries[4]?.querySelector('h3')).toHaveTextContent('Reactor');
  expect(entries[5]).toContainElement(screen.getByRole('heading', { name: 'Shuttle Bay' }));
  expect(steps).not.toContainElement(screen.getByRole('heading', { name: 'Jump Drive' }));
  const production = (ship.systems ?? []).filter(system => !['Storage', 'Reactor', 'Shuttle Bay', 'Jump Drive', 'Fighter Bay', 'Ram Scoop'].includes(system.name));
  for (const system of production) expect(entries[4]).toContainElement(screen.getByRole('heading', { name: system.name }));

  if (ship.id === 'capybara' || ship.id === 'icebreaker') {
    expect(jump.getByText('If Upgraded (By Shepherd)', { selector: 'dt' })).toBeVisible();
    expect(jump.getByText('If Damaged', { selector: 'dt' })).toBeVisible();
    expect(jump.getByText('a jump fails on a roll of 1–3.', { selector: 'dd' })).toBeVisible();
    expect(jump.getByText('Condition', { selector: 'dt' })).toBeVisible();
  }
});

// #645 (aboard ship, item 1): a scout taxi carried the member to the Shepherd's part, and their own ship is in
// the other part. The console's telemetry names the ship they are aboard and its coordinates, and marks the
// readings of their own ship, which their part does not hold, as unavailable, instead of reading 0000 and
// printed defaults.
describe('a taxi passenger\'s console telemetry (#645)', () => {
  const aboardShepherd = {
    groupId: 'fleet-2', fleetGroupVesselIds: ['shepherd'], shipId: 'shepherd', currentCoordinate: '1413',
    knownCoordinates: ['0000', '1413'], knownSystems: {}, pursuitDistance: 1, navigationLogs: [], revision: 4,
  };
  const reading = (label: string) => screen.getByText(label, { selector: 'dt' }).closest('div')?.querySelector('dd');
  function seat(roleId: string, playerDiscovery: Record<string, unknown>) {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(
      { id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'gm1', createdAt: '', updatedAt: '',
        activeVesselIds: ['aegis', 'shepherd', 'refinery-124'], fleetPartitionRevision: 2, playerDiscovery } as never,
      { uid: 'p1', sessionId: 's1', displayName: 'Passenger', role: 'player', seatId: roleId, assignedRoleId: roleId,
        activeConsoleRoleId: roleId, fleetGroupId: playerDiscovery.groupId as string, connected: true, joinedAt: '' },
    );
    useSessionStore.getState().setConnection('offline');
  }
  const shipState = (shipId: string): ShipConsoleProjection => ({
    shipId, currentTurn: 4, galacticCoordinate: '0000', unrest: 0, navigationLogs: { [shipId]: [] }, upgrades: [],
    consoleLocked: false,
  });

  it.each([
    ['aegis', 'wing-commander', 'AEGIS'],
    // Review N3 (C19): the Admiral's console is the AEGIS's other fleet-role console.
    ['aegis', 'admiral', 'AEGIS'],
    ['refinery-124', 'refinery-124-engineer', 'Refinery 124'],
  ] as const)('names the Shepherd and its coordinates on a %s %s console whose ship is in another part', (shipId, roleId, name) => {
    const ship = SHIPS.find(candidate => candidate.id === shipId)!;
    const role = ship.roles.find(candidate => candidate.id === roleId)!;
    seat(roleId, aboardShepherd);

    renderWorkspace(<FleetConsoleWorkspace ship={ship} role={role} fuel={0} galacticCoordinate="0000"
      shipState={shipState(shipId)} />);

    expect(reading('Aboard')).toHaveTextContent('Shepherd');
    expect(reading('Galactic coordinates')).toHaveTextContent('1413');
    expect(reading('Fuel in stores')).toHaveTextContent('Unavailable');
    expect(reading('Damage state')).toHaveTextContent('Unavailable');
    expect(screen.getByText(`You are aboard the Shepherd. The ${name} is in another part of the fleet, ` +
      'so its fuel and damage are unavailable here.')).toBeVisible();
  });

  it('keeps the console ship\'s own readings for its crew aboard it', () => {
    const ship = SHIPS.find(candidate => candidate.id === 'aegis')!;
    const role = ship.roles.find(candidate => candidate.id === 'wing-commander')!;
    seat('wing-commander', { ...aboardShepherd, groupId: 'fleet-1', fleetGroupVesselIds: ['aegis'], shipId: 'aegis' });

    renderWorkspace(<FleetConsoleWorkspace ship={ship} role={role} fuel={0} galacticCoordinate="0000"
      shipState={{ ...shipState('aegis'), galacticCoordinate: '1413',
        resources: { ore: 0, fuel: 7, food: 0, water: 0, materials: 0, securityTeams: 0 } }} />);

    expect(screen.queryByText('Aboard', { selector: 'dt' })).not.toBeInTheDocument();
    expect(reading('Galactic coordinates')).toHaveTextContent('1413');
    expect(reading('Fuel in stores')).toHaveTextContent('7');
    expect(screen.queryByText(/You are aboard/)).not.toBeInTheDocument();
  });
});

// #645 review N1: lower on a taxi passenger's console, the cards still read the console ship's state, which the
// member session does not hold for a ship in another part. Each card says the reading is unavailable where they
// stand and what brings it back, instead of a printed default shown as if it were current.
describe('a taxi passenger\'s console cards (#645 N1)', () => {
  const aboard = (shipId: string, groupId = 'fleet-2') => ({
    groupId, fleetGroupVesselIds: [shipId], shipId, currentCoordinate: '1413',
    knownCoordinates: ['0000', '1413'], knownSystems: {}, pursuitDistance: 1, navigationLogs: [], revision: 4,
  });
  function seat(roleId: string, playerDiscovery: ReturnType<typeof aboard>) {
    useSessionStore.getState().reset();
    useSessionStore.getState().setIdentity(
      { id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'gm1', createdAt: '', updatedAt: '',
        fleetPartitionRevision: 2, playerDiscovery } as never,
      { uid: 'p1', sessionId: 's1', displayName: 'Passenger', role: 'player', seatId: roleId, assignedRoleId: roleId,
        activeConsoleRoleId: roleId, fleetGroupId: playerDiscovery.groupId, connected: true, joinedAt: '' },
    );
    useSessionStore.getState().setConnection('live');
    useSessionStore.getState().setSessionSnapshotFreshness('server');
  }
  // The console projection as the client builds it for a ship the member session holds nothing of: printed
  // resources, no damage, coordinate 0000 (projectShipState's defaults).
  const printedState = (shipId: string): ShipConsoleProjection => ({
    shipId, currentTurn: 4, galacticCoordinate: '0000', unrest: 0, navigationLogs: { [shipId]: [] }, upgrades: [],
    resources: { ore: 12, fuel: 5, food: 9, water: 4, materials: 0, securityTeams: 0 }, consoleLocked: false,
  });
  function openConsole(shipId: string, roleId: string) {
    const ship = SHIPS.find(candidate => candidate.id === shipId)!;
    const role = ship.roles.find(candidate => candidate.id === roleId)!;
    return renderWorkspace(<FleetConsoleWorkspace ship={ship} role={role} fuel={5} galacticCoordinate="0000"
      shipState={printedState(shipId)} />);
  }
  const conditions = () => screen.getAllByText('Condition', { selector: 'dt' })
    .map(term => term.closest('div')?.querySelector('dd')?.textContent ?? '');

  it.each([
    ['refinery-124', 'refinery-124-engineer', 'Refinery 124'],
    ['dione', 'dione-engineer', 'Dione'],
    ['aegis', 'admiral', 'AEGIS'],
  ] as const)('says every %s system card\'s condition is unavailable aboard the Shepherd', (shipId, roleId, name) => {
    seat(roleId, aboard('shepherd'));
    openConsole(shipId, roleId);

    const read = conditions();
    expect(read.length).toBeGreaterThan(0);
    expect(new Set(read)).toEqual(new Set([
      `Unavailable aboard the Shepherd // shown again when the ${name} is in your part of the fleet`,
    ]));
    expect(screen.queryAllByRole('article', { name: /system \/\/ operational$/i })).toHaveLength(0);
  });

  // The jump drive took its destination digits and its "Jump to" button from the console ship's coordinate,
  // which a passenger's session never holds, so every ship read 0000 (review N1, S2).
  it.each([
    ['aegis', 'admiral', 'AEGIS', 'shepherd', 'Shepherd'],
    ['capybara', 'capybara-captain', 'Capybara', 'shepherd', 'Shepherd'],
    ['dione', 'dione-captain', 'Dione', 'shepherd', 'Shepherd'],
    ['icebreaker', 'icebreaker-captain', 'Icebreaker', 'shepherd', 'Shepherd'],
    ['shepherd', 'shepherd-captain', 'Shepherd', 'quellon', 'Quellon'],
    ['quellon', 'quellon-captain', 'Quellon', 'shepherd', 'Shepherd'],
    ['refinery-124', 'refinery-124-captain', 'Refinery 124', 'shepherd', 'Shepherd'],
  ] as const)('gives a passenger no %s jump controls and says why', (shipId, roleId, name, aboardId, aboardName) => {
    seat(roleId, aboard(aboardId));
    openConsole(shipId, roleId);

    const card = screen.getByRole('article', { name: /^jump drive system/i });
    expect(within(card).getByText(`Jump controls unavailable aboard the ${aboardName} // shown again when the ` +
      `${name} is in your part of the fleet`)).toBeVisible();
    expect(within(card).queryByRole('button', { name: /jump/i })).not.toBeInTheDocument();
    expect(within(card).queryByRole('group', { name: /coordinate digit/i })).not.toBeInTheDocument();
    expect(card).not.toHaveTextContent('0000');
  });

  it('keeps the jump controls for crew aboard the console ship', () => {
    seat('dione-captain', aboard('dione', 'fleet-1'));
    openConsole('dione', 'dione-captain');

    const card = screen.getByRole('article', { name: /^jump drive system/i });
    expect(within(card).getByRole('group', { name: /coordinate digit/i })).toBeVisible();
    expect(within(card).queryByText(/Jump controls unavailable/)).not.toBeInTheDocument();
  });

  // The Refinery 124 production step read "Live stores" from the printed stores the client fills in for a ship
  // whose state it does not hold (review N1).
  it('says the Refinery 124 live stores are unavailable aboard the Shepherd, not its printed stores', () => {
    seat('refinery-124-engineer', aboard('shepherd'));
    openConsole('refinery-124', 'refinery-124-engineer');

    const production = screen.getByRole('group', { name: 'Refinery 124 production consoles' });
    expect(within(production).getByText(/^Resolve or explicitly skip/)).toHaveTextContent(
      'Live stores: unavailable aboard the Shepherd // shown again when the Refinery 124 is in your part of the fleet.');
    expect(production).not.toHaveTextContent(/\d+ food/);
  });

  // The same step's refinery fields counted the ore available from those printed stores.
  it('counts no ore available to refine from the printed stores for a passenger', () => {
    seat('refinery-124-engineer', aboard('shepherd'));
    openConsole('refinery-124', 'refinery-124-engineer');

    const production = screen.getByRole('group', { name: 'Refinery 124 production consoles' });
    expect(within(production).getByRole('spinbutton', { name: 'Fuel Refinery ore to refine' }).closest('label'))
      .not.toHaveTextContent(/available/);
  });

  it('keeps the live stores for crew aboard the Refinery 124', () => {
    seat('refinery-124-engineer', aboard('refinery-124', 'fleet-1'));
    openConsole('refinery-124', 'refinery-124-engineer');

    const production = screen.getByRole('group', { name: 'Refinery 124 production consoles' });
    expect(production).toHaveTextContent('Live stores: 9 food // 4 water // 0 materials // 12 ore // 5 fuel.');
    expect(within(production).getByRole('spinbutton', { name: 'Fuel Refinery ore to refine' }).closest('label'))
      .toHaveTextContent('of 10 available');
  });

  it('keeps the condition readings for crew aboard the console ship', () => {
    seat('refinery-124-engineer', aboard('refinery-124', 'fleet-1'));
    openConsole('refinery-124', 'refinery-124-engineer');

    expect(new Set(conditions())).toEqual(new Set(['Operational']));
  });
});
