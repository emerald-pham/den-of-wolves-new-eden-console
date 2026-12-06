import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { GameSession } from '@/types/game';
import GmStarmapModule from './GmStarmapModule';
import { SESSION_STORAGE_KEY, useSessionStore } from '@/store/useSessionStore';
import { STAR_CHART_SYSTEMS as LEGACY_SYSTEMS, siteForCoordinate } from '@/data/starChart';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';

const ORGANISER_SYSTEMS = Object.fromEntries(LEGACY_SYSTEMS.map((system, index) => [
  `system-${String(index + 1).padStart(2, '0')}`, system.coordinate,
]));
const organiserSitesFor = (chart: 'A' | 'B' | 'C') => Object.fromEntries(LEGACY_SYSTEMS.flatMap((system) => {
  const site = siteForCoordinate(system.coordinate, chart);
  return site ? [[system.coordinate, site]] : [];
}));

vi.mock('@/lib/sessionService', () => ({
  moveShipToLocation: vi.fn().mockResolvedValue({
    shipId: 'aegis', origin: '0000', destination: '5143', stardate: '2026.250.130409',
  }),
}));

const { moveShipToLocation } = await import('@/lib/sessionService');

const session = {
  id: 's1', name: 'Table one', joinCode: '4821', phase: 'active', ownerUid: 'gm',
  createdAt: '2026-09-07T00:00:00.000Z', updatedAt: '2026-09-07T00:00:00.000Z',
  currentTurn: 1,
  shipGalacticCoordinates: { aegis: '0000', dione: '0000' },
  shipNavigationLogs: { aegis: [], dione: [] },
  organiserSystems: ORGANISER_SYSTEMS,
  organiserSites: organiserSitesFor('A'),
} as unknown as GameSession;

it('lets the GM select a ship, click a system, and move that ship there', async () => {
  const user = userEvent.setup();
  render(<GmStarmapModule session={session} />);

  const module = screen.getByRole('region', { name: 'GM starmap' });
  await user.selectOptions(within(module).getByRole('combobox', { name: /ship to move/i }), 'aegis');
  await user.click(within(module).getByRole('button', { name: /system 5143/i }));
  await user.click(within(module).getByRole('button', { name: /move ship to location/i }));

  expect(moveShipToLocation).toHaveBeenCalledWith('aegis', '5143');
});

it('shows every GM coordinate even when the selected ship knows only its origin', async () => {
  const user = userEvent.setup();
  render(<GmStarmapModule session={{ ...session, playerDiscovery: {
    groupId: 'fleet-1', shipId: 'aegis', currentCoordinate: '0000',
    knownCoordinates: ['0000'], knownSystems: { 'system-01': '0000' },
    navigationLogs: [], pursuitDistance: 0, revision: 0,
  } }} />);
  const module = screen.getByRole('region', { name: 'GM starmap' });
  for (const coordinate of Object.values(ORGANISER_SYSTEMS)) {
    expect(within(module).getByRole('button', { name: new RegExp(`^System ${coordinate} //`) }))
      .toHaveAttribute('data-system-coordinate', coordinate);
  }
  await user.selectOptions(within(module).getByRole('combobox', { name: /ship to move/i }), 'dione');
  expect(module.querySelectorAll('[data-system-coordinate]')).toHaveLength(22);
});

it('does not render an old organiser chart on reload before a fresh GM projection arrives', async () => {
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ version: 1, state: {
    session, me: { uid: 'gm', sessionId: 's1', role: 'gm' },
    gmInstance: { id: 'old', uid: 'gm', sessionId: 's1' }, lastRoute: '/gm',
  } }));
  await useSessionStore.persist.rehydrate();
  const { rerender } = render(<GmStarmapModule session={useSessionStore.getState().session!} />);
  const module = screen.getByRole('region', { name: 'GM starmap' });
  expect(module).not.toHaveTextContent('8378');
  expect(module.querySelector('[data-system-coordinate="8378"]')).toBeNull();
  // The authorized live read can still restore the full chart after reload.
  useSessionStore.getState().setSession(session);
  rerender(<GmStarmapModule session={useSessionStore.getState().session!} />);
  expect(within(module).getByRole('button', { name: /^System 8378 \/\// })).toBeInTheDocument();
  useSessionStore.getState().reset();
  localStorage.clear();
});

it.each(['debrief', 'failure'] as const)('freezes ship movement during %s endgame evaluation', async (phase) => {
  const user = userEvent.setup();
  vi.mocked(moveShipToLocation).mockClear();
  render(<GmStarmapModule session={{ ...session, phase }} />);

  const module = screen.getByRole('region', { name: 'GM starmap' });
  await user.click(within(module).getByRole('button', { name: /system 5143/i }));

  expect(within(module).getByRole('button', { name: /move ship to location/i })).toBeDisabled();
  expect(within(module).getByRole('status')).toHaveTextContent(
    /endgame evaluation.*ship movement is frozen/i,
  );
  expect(moveShipToLocation).not.toHaveBeenCalled();
});

it('disables GM starmap relocation controls during the single-player Demo', async () => {
  const user = userEvent.setup();
  vi.mocked(moveShipToLocation).mockClear();
  render(<GmStarmapModule session={{
    ...session,
    singlePlayerDemo: { status: 'active', finalCycle: 1 },
  } as unknown as GameSession} />);

  const module = screen.getByRole('region', { name: 'GM starmap' });
  await user.click(within(module).getByRole('button', { name: /system 5143/i }));

  expect(within(module).getByRole('button', { name: /move ship to location/i })).toBeDisabled();
  expect(within(module).getByRole('status')).toHaveTextContent(/demo mode.*ship relocation is unavailable/i);
  expect(moveShipToLocation).not.toHaveBeenCalled();
});

it('keeps an enabled toggle from plotting Capybara outside the canonical expansion roster', () => {
  render(<GmStarmapModule session={{
    ...session,
    playerCount: 8,
    expansion: 'base',
    capybaraEnabled: true,
    activeRoleIds: ['admiral'],
    activeVesselIds: ['aegis'],
  } as unknown as GameSession} />);

  expect(within(screen.getByRole('region', { name: 'GM starmap' }))
    .queryByRole('option', { name: 'Capybara' })).not.toBeInTheDocument();
});

it('shows the GM each authoritative split group without merging location or pursuit', () => {
  render(<GmStarmapModule session={{
    ...session,
    activeVesselIds: ['aegis', 'dione', 'shepherd'],
    shipGalacticCoordinates: { aegis: '5143', dione: '6798', shepherd: '6798' },
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-2', shepherd: 'fleet-2' },
    pursuitGroups: { 'fleet-1': 4, 'fleet-2': 7 },
  } as unknown as GameSession} />);

  const status = screen.getByRole('region', { name: 'GM fleet group status' });
  const first = within(status).getByRole('region', { name: 'Part with AEGIS status' });
  const second = within(status).getByRole('region', { name: 'Part with Dione and Shepherd status' });
  expect(first).toHaveTextContent('AEGIS');
  expect(first).toHaveTextContent('5143');
  expect(first).toHaveTextContent('4 / 10');
  expect(second).toHaveTextContent('DIONE // SHEPHERD');
  expect(second).toHaveTextContent('6798');
  expect(second).toHaveTextContent('7 / 10');
  expect(status).toHaveTextContent('Ordinary communications remain within each group');
});

it('gives the GM each part\'s pursuit distance and last change with its cause, and hides a stale one (#620)', () => {
  render(<GmStarmapModule session={{
    ...session,
    activeVesselIds: ['aegis', 'dione', 'shepherd'],
    shipGalacticCoordinates: { aegis: '5143', dione: '6798', shepherd: '6798' },
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-2', shepherd: 'fleet-2' },
    pursuitGroups: { 'fleet-1': 3, 'fleet-2': 7 },
    pursuitPartReceipts: {
      'fleet-1': {
        cause: 'jump', scoreBefore: 5, scoreAfter: 3, distanceBefore: 1, distanceAfter: 3, cycleRise: 0,
      },
      'fleet-2': {
        cause: 'cycle', scoreBefore: 4, scoreAfter: 6, distanceBefore: 2, distanceAfter: 2, cycleRise: 2,
      },
    },
  } as unknown as GameSession} />);

  const status = screen.getByRole('region', { name: 'GM fleet group status' });
  const first = within(status).getByRole('region', { name: 'Part with AEGIS status' });
  expect(first).toHaveTextContent('Pursuit distance3 systems from 0000');
  expect(first).toHaveTextContent(
    'Last change // ship movement: 5 → 3. −2: this part of the fleet now counts 3 systems from 0000, up from 1.',
  );
  const second = within(status).getByRole('region', { name: 'Part with Dione and Shepherd status' });
  expect(second).toHaveTextContent('7 / 10');
  expect(second).not.toHaveTextContent('Last change');
});

// #620: the rules restrict players, not facilitators, from talking between the
// parts of a split fleet, so the facilitator reads each part's group notes beside
// that part's ships. The facilitator view is read-only: it sends nothing.
it('shows the facilitator each part\'s group notes beside that part\'s ships, read-only (#620)', async () => {
  const splitSession = {
    ...session,
    activeVesselIds: ['aegis', 'dione', 'shepherd'],
    shipGalacticCoordinates: { aegis: '5143', dione: '6798', shepherd: '6798' },
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-2', shepherd: 'fleet-2' },
    pursuitGroups: { 'fleet-1': 4, 'fleet-2': 7 },
    fleetPartitionRevision: 1,
  } as unknown as GameSession;
  useSessionStore.getState().reset();
  onTestFinished(() => useSessionStore.getState().reset());
  useSessionStore.setState({ session: splitSession,
    me: { uid: 'gm', sessionId: 's1', role: 'gm', fleetGroupId: 'fleet-1' } as never,
    gmInstance: { id: 'bridge', sessionId: 's1', uid: 'gm' } as never,
    connection: 'live', sessionSnapshotFreshness: 'server' });
  const transport = createInMemoryCommandTransport((callable) => {
    if (callable !== 'readFacilitatorFleetGroupNotes') throw new Error(`No in-memory reply for ${callable}.`);
    return { parts: [
      { groupId: 'fleet-1', shipIds: ['aegis'], messages: [
        { id: 'n1', actorUid: 'wing', text: 'AEGIS holds at the jump point.', sentAt: '2026-09-30T10:00:00.000Z' }] },
      { groupId: 'fleet-2', shipIds: ['dione', 'shepherd'], messages: [
        { id: 'n2', actorUid: 'captain', text: 'Dione needs water before the next jump.', sentAt: '2026-09-30T10:01:00.000Z' }] },
    ] };
  });
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <GmStarmapModule session={splitSession} />
  </CommandClientContext.Provider>);

  const status = screen.getByRole('region', { name: 'GM fleet group status' });
  const first = within(status).getByRole('region', { name: 'Part with AEGIS status' });
  const second = within(status).getByRole('region', { name: 'Part with Dione and Shepherd status' });
  expect(await within(first).findByText('AEGIS holds at the jump point.')).toBeVisible();
  expect(within(first).queryByText('Dione needs water before the next jump.')).toBeNull();
  expect(within(second).getByText('Dione needs water before the next jump.')).toBeVisible();
  expect(within(second).queryByText('AEGIS holds at the jump point.')).toBeNull();
  expect(within(status).queryByRole('textbox')).toBeNull();
  expect(transport.calls).toEqual([
    { callable: 'readFacilitatorFleetGroupNotes', payload: { sessionId: 's1', instanceId: 'bridge' } },
  ]);
});

// #645 round 2: the facilitator holds the roster, so each part's note names its author by name and role.
it('names each part\'s note author by name and role from the facilitator\'s roster', async () => {
  const splitSession = {
    ...session,
    activeVesselIds: ['aegis', 'dione', 'shepherd'],
    shipGalacticCoordinates: { aegis: '5143', dione: '6798', shepherd: '6798' },
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-2', shepherd: 'fleet-2' },
    pursuitGroups: { 'fleet-1': 4, 'fleet-2': 7 },
    fleetPartitionRevision: 1,
  } as unknown as GameSession;
  useSessionStore.getState().reset();
  onTestFinished(() => useSessionStore.getState().reset());
  useSessionStore.setState({ session: splitSession,
    me: { uid: 'gm', sessionId: 's1', role: 'gm', fleetGroupId: 'fleet-1' } as never,
    gmInstance: { id: 'bridge', sessionId: 's1', uid: 'gm' } as never,
    connection: 'live', sessionSnapshotFreshness: 'server' });
  const transport = createInMemoryCommandTransport(() => ({ parts: [
    { groupId: 'fleet-1', shipIds: ['aegis'], messages: [
      { id: 'n1', actorUid: 'gm', text: 'Hold at the jump point.', sentAt: '2026-09-30T10:00:00.000Z' }] },
    { groupId: 'fleet-2', shipIds: ['dione', 'shepherd'], messages: [
      { id: 'n2', actorUid: 'captain', text: 'Dione needs water before the next jump.', sentAt: '2026-09-30T10:01:00.000Z' },
      { id: 'n3', actorUid: 'gone', text: 'Shepherd is ready.', sentAt: '2026-09-30T10:02:00.000Z' }] },
  ] }));
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <GmStarmapModule session={splitSession} players={[{ uid: 'captain', displayName: 'Rhea', assignedRoleId: 'dione-captain' }]} />
  </CommandClientContext.Provider>);

  const status = screen.getByRole('region', { name: 'GM fleet group status' });
  const own = (await within(status).findByText('Hold at the jump point.')).closest('li')!;
  expect(own).toHaveTextContent(/^Hold at the jump point\.You \/\/ /);
  const named = within(status).getByText('Dione needs water before the next jump.').closest('li')!;
  expect(named).toHaveTextContent(/^Dione needs water before the next jump\.Rhea \(Dione Captain\) \/\/ /);
  const unlisted = within(status).getByText('Shepherd is ready.').closest('li')!;
  expect(unlisted).toHaveTextContent(/^Shepherd is ready\.Another crew member \/\/ /);
});

// Review 8 N7 (#620): a part whose stored notes cannot be read says so; the others still show.
it('marks only the part whose notes cannot be read, and still shows the other part\'s notes', async () => {
  const splitSession = {
    ...session,
    activeVesselIds: ['aegis', 'dione', 'shepherd'],
    shipGalacticCoordinates: { aegis: '5143', dione: '6798', shepherd: '6798' },
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-2', shepherd: 'fleet-2' },
    pursuitGroups: { 'fleet-1': 4, 'fleet-2': 7 },
    fleetPartitionRevision: 1,
  } as unknown as GameSession;
  useSessionStore.getState().reset();
  onTestFinished(() => useSessionStore.getState().reset());
  useSessionStore.setState({ session: splitSession,
    me: { uid: 'gm', sessionId: 's1', role: 'gm', fleetGroupId: 'fleet-1' } as never,
    gmInstance: { id: 'bridge', sessionId: 's1', uid: 'gm' } as never,
    connection: 'live', sessionSnapshotFreshness: 'server' });
  const transport = createInMemoryCommandTransport(() => ({ parts: [
    { groupId: 'fleet-1', shipIds: ['aegis'], messages: [
      { id: 'n1', actorUid: 'wing', text: 'AEGIS holds at the jump point.', sentAt: '2026-09-30T10:00:00.000Z' }] },
    { groupId: 'fleet-2', shipIds: ['dione', 'shepherd'], messages: [], notesUnavailable: true },
  ] }));
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <GmStarmapModule session={splitSession} />
  </CommandClientContext.Provider>);

  const status = screen.getByRole('region', { name: 'GM fleet group status' });
  const first = within(status).getByRole('region', { name: 'Part with AEGIS status' });
  const second = within(status).getByRole('region', { name: 'Part with Dione and Shepherd status' });
  expect(await within(first).findByText('AEGIS holds at the jump point.')).toBeVisible();
  expect(within(second).getByText(
    'This part\'s stored group notes cannot be read.')).toBeVisible();
});

it('removes a destroyed selected ship while keeping living movement choices and fallback', async () => {
  const user = userEvent.setup();
  vi.mocked(moveShipToLocation).mockClear();
  const { rerender } = render(<GmStarmapModule session={{
    ...session,
    activeVesselIds: ['aegis', 'dione'],
  } as unknown as GameSession} />);
  const module = screen.getByRole('region', { name: 'GM starmap' });

  await user.selectOptions(within(module).getByRole('combobox', { name: /ship to move/i }), 'dione');
  await user.click(within(module).getByRole('button', { name: /system 5143/i }));

  rerender(<GmStarmapModule session={{
    ...session,
    activeVesselIds: ['aegis', 'dione'],
    shipDamage: {
      dione: { damagedSystemIds: ['reactor'], destroyed: true },
    },
  } as unknown as GameSession} />);

  const selector = within(module).getByRole('combobox', { name: /ship to move/i });
  await vi.waitFor(() => expect(selector).toHaveValue('aegis'));
  expect(within(module).queryByRole('option', { name: 'Dione' })).not.toBeInTheDocument();
  expect(within(module).getByRole('option', { name: /aegis/i })).toBeInTheDocument();
  expect(within(module).getByRole('button', { name: /system 0000/i })).toHaveAccessibleName(/AEGIS/);
  expect(within(module).getByRole('button', { name: /system 0000/i })).not.toHaveAccessibleName(/DIONE/);

  await user.click(within(module).getByRole('button', { name: /move ship to location/i }));
  expect(moveShipToLocation).toHaveBeenCalledWith('aegis', '5143');
});


it('follows authoritative chart changes instead of keeping a local overlay selection', () => {
  const { rerender } = render(<GmStarmapModule session={{ ...session, chartId: 'B', organiserSites: organiserSitesFor('B') }} />);
  expect(screen.getByText('Chart B // labelled overlay')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /system 6798.*active wolf fortress/i })).toBeInTheDocument();
  expect(screen.queryByRole('group', { name: 'Organiser chart' })).not.toBeInTheDocument();

  rerender(<GmStarmapModule session={{ ...session, chartId: 'C', organiserSites: organiserSitesFor('C') }} />);
  expect(screen.getByText('Chart C // labelled overlay')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /system 6798.*ancient jump ring/i })).toBeInTheDocument();

  rerender(<GmStarmapModule session={{ ...session, chartId: 'C', organiserSites: organiserSitesFor('B'), setup: {
    playerCount: 8, chartId: 'B', expansion: 'base', turnLimit: 8,
    dioneEnabled: false, capybaraEnabled: false, universalArbourEnabled: false,
    wolfCultEnabled: false, activeRoleIds: ['admiral'], activeVesselIds: ['aegis'],
  } }} />);
  expect(screen.getByText('Chart B // labelled overlay')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /system 6798.*active wolf fortress/i })).toBeInTheDocument();
});

// #645: the facilitator reads each part of a split fleet by its ships, never by its
// internal group id, in its heading, its region name or its notes list.
it('names each fleet group card by its ships instead of its group id', async () => {
  const splitSession = {
    ...session,
    activeVesselIds: ['aegis', 'dione', 'shepherd'],
    shipGalacticCoordinates: { aegis: '5143', dione: '6798', shepherd: '6798' },
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-2', shepherd: 'fleet-2' },
    pursuitGroups: { 'fleet-1': 4, 'fleet-2': 7 },
    fleetPartitionRevision: 1,
  } as unknown as GameSession;
  useSessionStore.getState().reset();
  onTestFinished(() => useSessionStore.getState().reset());
  useSessionStore.setState({ session: splitSession,
    me: { uid: 'gm', sessionId: 's1', role: 'gm', fleetGroupId: 'fleet-1' } as never,
    gmInstance: { id: 'bridge', sessionId: 's1', uid: 'gm' } as never,
    connection: 'live', sessionSnapshotFreshness: 'server' });
  const transport = createInMemoryCommandTransport(() => ({ parts: [
    { groupId: 'fleet-1', shipIds: ['aegis'], messages: [
      { id: 'n1', actorUid: 'wing', text: 'AEGIS holds at the jump point.', sentAt: '2026-09-30T10:00:00.000Z' }] },
    { groupId: 'fleet-2', shipIds: ['dione', 'shepherd'], messages: [
      { id: 'n2', actorUid: 'captain', text: 'Dione needs water.', sentAt: '2026-09-30T10:01:00.000Z' }] },
  ] }));
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <GmStarmapModule session={splitSession} />
  </CommandClientContext.Provider>);

  const status = screen.getByRole('region', { name: 'GM fleet group status' });
  const first = within(status).getByRole('region', { name: 'Part with AEGIS status' });
  const second = within(status).getByRole('region', { name: 'Part with Dione and Shepherd status' });
  expect(within(first).getByRole('heading', { level: 4 })).toHaveTextContent('Part with AEGIS');
  expect(within(second).getByRole('heading', { level: 4 })).toHaveTextContent('Part with Dione and Shepherd');
  expect(await within(second).findByRole('list', { name: 'Part with Dione and Shepherd group notes' })).toBeVisible();
  expect(status).not.toHaveTextContent(/fleet-\d/i);
  const names = [...status.querySelectorAll('[aria-label]')].map((element) => element.getAttribute('aria-label'));
  expect(names.filter((name) => /fleet-\d/i.test(name ?? ''))).toEqual([]);
});
