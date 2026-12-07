import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import FleetConsoleWorkspace from './FleetConsoleWorkspace';
import { SHIPS } from '@/data/ships';
import type { ShipConsoleProjection } from '@/lib/shipStateProjection';
import { useSessionStore } from '@/store/useSessionStore';
import PresidentOffice from '@/routes/PresidentOffice';

// #645 round 2: a taxi passenger's own ship is in another part of the fleet, so the member session holds none of
// its state and the client fills in printed defaults. Every card on their role console that reads that ship says
// the reading is unavailable where they stand and what brings it back (as review N1 did for the system cards),
// instead of a printed default shown as current.
const aboard = (shipId: string, groupId = 'fleet-2') => ({
  groupId, fleetGroupVesselIds: [shipId], shipId, currentCoordinate: '1413',
  knownCoordinates: ['0000', '1413'], knownSystems: {}, pursuitDistance: 1, navigationLogs: [], revision: 4,
});

function seat(roleId: string, playerDiscovery: ReturnType<typeof aboard>, session: Record<string, unknown> = {}) {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity(
    { id: 's1', name: 'Table', joinCode: '1234', phase: 'active', ownerUid: 'gm1', createdAt: '', updatedAt: '',
      currentTurn: 4, fleetPartitionRevision: 2, playerDiscovery, ...session } as never,
    { uid: 'p1', sessionId: 's1', displayName: 'Passenger', role: 'player', seatId: roleId, assignedRoleId: roleId,
      activeConsoleRoleId: roleId, fleetGroupId: playerDiscovery.groupId, connected: true, joinedAt: '' },
  );
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

// The console projection as the client builds it for a ship the member session holds nothing of: printed stores,
// no damage, no upgrades, no maintenance cycle and coordinate 0000 (projectShipState's defaults).
const printedState = (shipId: string): ShipConsoleProjection => ({
  shipId, currentTurn: 4, galacticCoordinate: '0000', unrest: 0, navigationLogs: { [shipId]: [] }, upgrades: [],
  resources: { ore: 12, fuel: 5, food: 9, water: 4, materials: 1, securityTeams: 0 }, consoleLocked: false,
  ...(shipId === 'aegis' ? { fighterWingCounts: {} } : {}),
});

function openConsole(shipId: string, roleId: string, shipState: ShipConsoleProjection = printedState(shipId)) {
  const ship = SHIPS.find(candidate => candidate.id === shipId)!;
  const role = ship.roles.find(candidate => candidate.id === roleId)!;
  return render(<MemoryRouter>
    <FleetConsoleWorkspace ship={ship} role={role} fuel={5} galacticCoordinate="0000" writable shipState={shipState} />
  </MemoryRouter>);
}

const away = (name: string, aboardName = 'Shepherd') =>
  `aboard the ${aboardName} // shown again when the ${name} is in your part of the fleet`;
const reading = (card: HTMLElement, label: string) =>
  within(card).getByText(label, { selector: 'dt' }).closest('div')?.querySelector('dd')?.textContent ?? '';

describe('a taxi passenger\'s Wing Commander flight group (#645 round 2)', () => {
  // The fighter wing cards read the printed materials (1), a standard Construction Bay (no upgrades) and the
  // fighter bays as operational with no maintenance cycle, and blamed the server for an unpublished count.
  it('says every fighter wing reading is unavailable aboard the Shepherd', () => {
    seat('wing-commander', aboard('shepherd'));
    openConsole('aegis', 'wing-commander');

    for (const name of ['Fighter Wing Alpha', 'Fighter Wing Bravo']) {
      const card = screen.getByRole('heading', { name }).closest('article')!;
      expect(within(card).getByRole('status')).toHaveTextContent(`Unavailable ${away('AEGIS')}`);
      for (const label of ['Effective capacity', 'Launch eligibility', 'Live strength', 'Construction materials',
        'Charge', 'Upgrade source']) {
        expect(reading(card, label)).toBe('Unavailable');
      }
      expect(reading(card, 'Condition')).toBe(`Unavailable ${away('AEGIS')}`);
      // The build button's label keeps its printed cost (1 material); no reading may count the AEGIS's stores.
      expect(card).not.toHaveTextContent(/Construction Bay standard|server has not published/);
      expect(within(card).getByText(`Build unavailable ${away('AEGIS')}`)).toBeVisible();
      expect(within(card).getByRole('button', { name: /build 1 fighter/i })).toBeDisabled();
    }
  });

  it('offers a passenger no fighter exchange and says why, without the printed wing capacity', () => {
    seat('wing-commander', aboard('shepherd'));
    openConsole('aegis', 'wing-commander');

    const exchange = screen.getByRole('region', { name: 'Fighter Wing exchange' });
    expect(within(exchange).getByText(`Exchange unavailable ${away('AEGIS')}`)).toBeVisible();
    expect(exchange).not.toHaveTextContent(/Capacity \d+ per wing|holds up to \d+/);
    expect(within(exchange).getByRole('button', { name: /^move/i })).toBeDisabled();
  });

  it('keeps the fighter wing readings for crew aboard the AEGIS', () => {
    seat('wing-commander', aboard('aegis', 'fleet-1'));
    openConsole('aegis', 'wing-commander', { ...printedState('aegis'), damage: { damagedSystemIds: [], destroyed: false } });

    const card = screen.getByRole('heading', { name: 'Fighter Wing Alpha' }).closest('article')!;
    expect(reading(card, 'Effective capacity')).toBe('4 fighters // Construction Bay standard');
    expect(reading(card, 'Construction materials')).toBe('1 material');
    expect(reading(card, 'Condition')).toBe('Operational');
  });
});

describe('a taxi passenger\'s maintenance cycle (#645 round 2)', () => {
  // The maintenance lane offered to begin a cycle on a ship in another part, banded rations by the printed
  // survivor count and said no shuttles were docked, all from defaults the session filled in.
  it('offers a passenger no maintenance step and says why, with no live band or docking reading', () => {
    seat('refinery-124-engineer', aboard('shepherd'));
    openConsole('refinery-124', 'refinery-124-engineer');

    const cycle = screen.getByRole('region', { name: 'Refinery 124 maintenance cycle' });
    expect(within(cycle).getByText(`Maintenance unavailable ${away('Refinery 124')}`)).toBeVisible();
    for (const button of within(cycle).getAllByRole('button').filter(item => !/operations reference/i.test(item.textContent ?? ''))) {
      expect(button).toBeDisabled();
    }
    // The reference sits in a closed disclosure until opened, so it is read without the accessibility filter.
    expect(within(cycle).getByRole('complementary', { name: 'Refinery 124 maintenance reference', hidden: true }))
      .not.toHaveTextContent(/survivors/);
    expect(cycle).not.toHaveTextContent('No shuttles docked.');
  });

  it('keeps the maintenance lane open for crew aboard the Refinery 124', () => {
    // A whole Team Phase clock far in the future: a player's Team action fails closed without one (#679, #617 round 4).
    seat('refinery-124-engineer', aboard('refinery-124', 'fleet-1'), { turnPhase: { turn: 4, teamPhaseEndsAt: '2999-01-01T00:10:00.000Z', openAirspaceEndsAt: '2999-01-01T00:25:00.000Z', airspace: { state: 'restricted', tickerActive: true, pressAccess: false } } });
    openConsole('refinery-124', 'refinery-124-engineer');

    const cycle = screen.getByRole('region', { name: 'Refinery 124 maintenance cycle' });
    expect(within(cycle).getByRole('button', { name: 'Begin Maintenance Cycle: Cycle 4' })).toBeEnabled();
    expect(within(cycle).queryByText(/Maintenance unavailable/)).not.toBeInTheDocument();
    expect(cycle).toHaveTextContent('No shuttles docked.');
  });
});

describe('a taxi passenger\'s command records (#645 round 2)', () => {
  // The Admiral's directives page said none were published: the record is the AEGIS part's, not in the session.
  it('says the AEGIS fleet directives are unavailable aboard the Shepherd and offers no publication', () => {
    seat('admiral', aboard('shepherd'));
    openConsole('aegis', 'admiral');
    fireEvent.click(screen.getByRole('button', { name: 'Fleet directives' }));

    const directives = screen.getByRole('region', { name: 'Admiral policy and defence coordination' });
    expect(within(directives).getByText(`Fleet directives unavailable ${away('AEGIS')}`)).toBeVisible();
    expect(directives).not.toHaveTextContent('No fleet directives published');
    for (const field of within(directives).getAllByRole('textbox')) expect(field).toBeDisabled();
  });

  // The P.D.F. Colonel's escort wing read four of four fighters, not launched and no losses: printed defaults.
  it('says the PDF Escort Fighter Wing readings are unavailable aboard the Shepherd', () => {
    seat('refinery-124-pdf-colonel', aboard('shepherd'));
    openConsole('refinery-124', 'refinery-124-pdf-colonel');

    const wing = screen.getByRole('region', { name: 'PDF Escort Fighter Wing' });
    for (const label of ['Fighters remaining', 'Launch state', 'Medium Range', 'Short Range', 'Wing losses']) {
      expect(reading(wing, label)).toBe('Unavailable');
    }
    expect(within(wing).getByText(`Escort wing unavailable ${away('Refinery 124')}`)).toBeVisible();
  });

  // The President's ledger read 0 of 8 political capital, no crisis and no ship to visit: the Dione's records.
  it('says the President\'s Dione ledger, visits and record are unavailable aboard the Shepherd', () => {
    seat('dione-president', aboard('shepherd'));
    openConsole('dione', 'dione-president');

    const ledger = screen.getByRole('region', { name: 'Political capital ledger' });
    expect(within(ledger).getByText(`Political capital unavailable ${away('Dione')}`)).toBeVisible();
    expect(ledger).not.toHaveTextContent(/\d+ \/ 8|No resolved crisis|No political capital activity/);
    const visit = screen.getByRole('region', { name: 'Presidential visit' });
    expect(within(visit).getByText(`Presidential visit unavailable ${away('Dione')}`)).toBeVisible();
    expect(visit).not.toHaveTextContent('No active ship has unrest to reduce.');
    const workspace = screen.getByRole('region', { name: 'President workspace' });
    expect(workspace).not.toHaveTextContent('No President actions recorded');
    expect(within(workspace).getByRole('textbox', { name: 'Decision record' })).toBeDisabled();
  });

  it('keeps the President\'s ledger for a President aboard the Dione', () => {
    seat('dione-president', aboard('dione', 'fleet-1'));
    openConsole('dione', 'dione-president');

    expect(screen.getByRole('region', { name: 'Political capital ledger' })).toHaveTextContent('0 / 8');
    expect(screen.queryByText(/unavailable aboard the/)).not.toBeInTheDocument();
  });
});

describe('an elected President in a part without the Dione (#645 round 3)', () => {
  // The office is the session's, not the Dione's: the member session sends an elected President their ledger and
  // record wherever they stand (#649), and the server admits their record and a visit within their own part.
  // Round 2's away gate read the Dione as their ship and closed the office on #/president.
  it('keeps the office ledger, visit and record open on #/president', () => {
    seat('icebreaker-captain', aboard('icebreaker'), {
      currentMemberIsPresident: true, activeVesselIds: ['dione', 'icebreaker'], shipUnrest: { icebreaker: 2 },
    });
    render(<MemoryRouter initialEntries={['/president']}><Routes>
      <Route path="/president" element={<PresidentOffice />} />
    </Routes></MemoryRouter>);

    expect(screen.getByRole('heading', { name: 'President\'s office' })).toBeVisible();
    expect(screen.queryByText(/unavailable aboard the/)).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Political capital ledger' })).toHaveTextContent('0 / 8');
    expect(within(screen.getByRole('region', { name: 'Presidential visit' }))
      .getByRole('combobox', { name: 'Ship to visit' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Decision record' })).toBeEnabled();
    expect(screen.getByText('No President actions recorded')).toBeVisible();
  });
});
