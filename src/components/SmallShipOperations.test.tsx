import type { ReactElement, ReactNode } from 'react';
import { act, render as renderUi, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { ClientGuardError, createCommandClient, type CommandClient } from '@/lib/commandClient';
import { commandErrorGuidance } from '@/lib/commandErrors';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import SmallShipOperations from './SmallShipOperations';

// #523: the panel sends on its command client's transport, so these tests read
// the in-memory server's calls instead of mocking the small-ship service.
let transport: InMemoryCommandTransport;
let client: CommandClient;
function Commands({ children }: Readonly<{ children: ReactNode }>) {
  return <CommandClientContext.Provider value={client}>{children}</CommandClientContext.Provider>;
}
const render = (ui: ReactElement) => renderUi(ui, { wrapper: Commands });
const maintenance = () => transport.calls.filter((call) => call.callable === 'runSmallShipMaintenance')
  .map((call) => call.payload);
const sentCharge = (smallShipId: string, expectedRevision: number, consoles: readonly string[]) => ({
  sessionId: 's1', smallShipId, action: 'reactor', expectedRevision, requestId: expect.any(String), consoles,
});

beforeEach(() => {
  transport = createInMemoryCommandTransport(() => ({ status: 'committed' }));
  client = createCommandClient(transport);
  useSessionStore.getState().reset();
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
  useSessionStore.getState().setSession({
    id: 's1', phase: 'active', currentTurn: 2, activeVesselIds: ['aegis'],
    smallShipStates: {
      gorgoneion: {
        id: 'gorgoneion', hostShipId: 'aegis', dockingRevision: 1,
        population: 1_000, unrest: 0,
        cycle: { step: 0, revision: 0, results: {}, charges: [] },
      },
    },
  } as never);
});

it('shows the registered Missile Array rule and points its charged firing choice to the Captain panel', () => {
  render(<SmallShipOperations />);

  const gorgoneion = screen.getByRole('region', { name: 'Gorgoneion small-ship operations' });
  const systems = within(gorgoneion).getByRole('region', { name: 'Gorgoneion registered systems' });
  const missileArray = within(systems).getByRole('article', {
    name: 'Missile Array system // live-below',
  });
  expect(missileArray).toHaveTextContent('Wolf attack // not charged');
  expect(missileArray).toHaveTextContent('At each range, roll 3 dice');
  expect(missileArray).toHaveTextContent('6+ / 5+ / 4+');
  expect(missileArray).toHaveTextContent('each target at most once per phase');
  expect(missileArray).toHaveTextContent(/live control.*Captain workspace/i);
  expect(within(missileArray).queryByRole('button')).not.toBeInTheDocument();
});

it('keeps a mutinous craft visible while disabling its ordinary operations', () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...session,
    smallShipStates: {
      ...session.smallShipStates,
      gorgoneion: {
        ...session.smallShipStates!.gorgoneion!,
        unrest: 8,
        mutiny: { status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'now' },
      },
    },
  });

  render(<SmallShipOperations />);
  const gorgoneion = screen.getByRole('region', { name: 'Gorgoneion small-ship operations' });
  expect(within(gorgoneion).getByText(/mutiny.*new captain/i)).toBeVisible();
  expect(within(gorgoneion).getByRole('button', { name: /Begin small-ship cycle/i })).toBeDisabled();
  expect(within(gorgoneion).getByRole('button', { name: /Undock after cycle/i })).toBeDisabled();
});

it('shows the Force Field before-targeting deadline without offering retroactive selection', () => {
  render(<SmallShipOperations />);

  const gorgoneion = screen.getByRole('region', { name: 'Gorgoneion small-ship operations' });
  const forceField = within(gorgoneion).getByRole('article', {
    name: 'Force Field Projector system // live-below',
  });
  expect(forceField).toHaveTextContent('Wolf attack // not charged');
  expect(forceField).toHaveTextContent('Before targeting, pick 1 ship');
  expect(forceField).toHaveTextContent('when the Wolf attack ends');
  expect(forceField).toHaveTextContent('that ship takes 2 less damage');
  expect(forceField).toHaveTextContent(/live control.*Captain workspace.*before-targeting.*current Captain and charge permit/i);
  expect(within(forceField).queryByRole('button')).not.toBeInTheDocument();
});

it('charges the canonical Missile Array id and renders only authoritative charge state', async () => {
  const user = userEvent.setup();
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...session,
    smallShipStates: {
      ...session.smallShipStates,
      gorgoneion: {
        ...session.smallShipStates!.gorgoneion!,
        cycle: { step: 4, revision: 7, results: {}, charges: [], turn: 2 },
      },
    },
  });
  render(<SmallShipOperations />);

  const gorgoneion = screen.getByRole('region', { name: 'Gorgoneion small-ship operations' });
  const missileArray = within(gorgoneion).getByRole('article', {
    name: 'Missile Array system // live-below',
  });
  expect(missileArray).toHaveTextContent('not charged');
  await user.click(within(gorgoneion).getByRole('checkbox', { name: 'Missile Array' }));
  await user.click(within(gorgoneion).getByRole('button', { name: 'Charge selected consoles' }));
  await waitFor(() => expect(maintenance()).toEqual([sentCharge('gorgoneion', 7, ['missile-array'])]));

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    smallShipStates: {
      ...useSessionStore.getState().session!.smallShipStates,
      gorgoneion: {
        ...useSessionStore.getState().session!.smallShipStates!.gorgoneion!,
        cycle: { step: 5, revision: 8, results: {}, charges: ['missile-array'], turn: 2 },
      },
    },
  }));
  expect(missileArray).toHaveTextContent('Wolf attack // charged');
  expect(within(missileArray).queryByRole('button')).not.toBeInTheDocument();
});

it('charges the canonical Force Field Projector id and renders only authoritative charge state', async () => {
  const user = userEvent.setup();
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...session,
    smallShipStates: {
      ...session.smallShipStates,
      gorgoneion: {
        ...session.smallShipStates!.gorgoneion!,
        cycle: { step: 4, revision: 9, results: {}, charges: [], turn: 2 },
      },
    },
  });
  render(<SmallShipOperations />);

  const gorgoneion = screen.getByRole('region', { name: 'Gorgoneion small-ship operations' });
  const forceField = within(gorgoneion).getByRole('article', {
    name: 'Force Field Projector system // live-below',
  });
  await user.click(within(gorgoneion).getByRole('checkbox', { name: 'Force Field Projector' }));
  await user.click(within(gorgoneion).getByRole('button', { name: 'Charge selected consoles' }));
  await waitFor(() => expect(maintenance()).toEqual([sentCharge('gorgoneion', 9, ['force-field-projector'])]));

  act(() => useSessionStore.getState().setSession({
    ...useSessionStore.getState().session!,
    smallShipStates: {
      ...useSessionStore.getState().session!.smallShipStates,
      gorgoneion: {
        ...useSessionStore.getState().session!.smallShipStates!.gorgoneion!,
        cycle: { step: 5, revision: 10, results: {}, charges: ['force-field-projector'], turn: 2 },
      },
    },
  }));
  expect(forceField).toHaveTextContent('Wolf attack // charged');
  expect(within(forceField).queryByRole('button')).not.toBeInTheDocument();
});

it('registers and charges the Vulcan Laser Cannon without exposing a firing control', async () => {
  const user = userEvent.setup();
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...session,
    smallShipStates: {
      ...session.smallShipStates,
      vulcan: {
        id: 'vulcan', hostShipId: 'aegis', dockingRevision: 1, population: 15_000, unrest: 0,
        cycle: { step: 4, revision: 11, results: {}, charges: [], turn: 2 },
      },
    },
  });
  render(<SmallShipOperations />);

  const vulcan = screen.getByRole('region', { name: 'Vulcan small-ship operations' });
  const laser = within(vulcan).getByRole('article', { name: 'Laser Cannon system // unavailable' });
  expect(laser).toHaveTextContent('Wolf attack // not charged');
  expect(laser).toHaveTextContent('medium and short range');
  expect(laser).toHaveTextContent('roll 2 dice');
  expect(laser).toHaveTextContent('1 damage on a 4+');
  expect(laser).toHaveTextContent(/action unavailable.*prompts 439 \/ 440/i);
  expect(within(laser).queryByRole('button')).not.toBeInTheDocument();

  await user.click(within(vulcan).getByRole('checkbox', { name: 'Laser Cannon' }));
  await user.click(within(vulcan).getByRole('button', { name: 'Charge selected consoles' }));
  await waitFor(() => expect(maintenance()).toEqual([sentCharge('vulcan', 11, ['laser-cannon'])]));
});

it.each([
  ['gorgoneion', 'Gorgoneion', 2],
  ['warrior', 'Warrior', 1],
] as const)('offers the working Repair Drones charge for %s within its reactor capacity', async (id, name, capacity) => {
  const user = userEvent.setup();
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...session,
    smallShipStates: {
      ...session.smallShipStates,
      [id]: {
        id, hostShipId: 'aegis', dockingRevision: 1, population: 1_000, unrest: 0,
        cycle: { step: 4, revision: 12, results: {}, charges: [], turn: 2 },
      },
    },
  });
  render(<SmallShipOperations />);
  const craft = screen.getByRole('region', { name: `${name} small-ship operations` });
  const drones = within(craft).getByRole('checkbox', { name: 'Repair Drones' });
  await user.click(drones);
  const otherChoices = within(craft).getAllByRole('checkbox').filter((choice) => choice !== drones);
  if (capacity === 1) otherChoices.forEach((choice) => expect(choice).toBeDisabled());
  else {
    await user.click(within(craft).getByRole('checkbox', { name: 'Missile Array' }));
    expect(within(craft).getByRole('checkbox', { name: 'Force Field Projector' })).toBeDisabled();
  }
  await user.click(within(craft).getByRole('button', { name: 'Charge selected consoles' }));
  await waitFor(() => expect(maintenance()).toEqual([
    sentCharge(id, 12, capacity === 1 ? ['repair-drones'] : ['repair-drones', 'missile-array']),
  ]));
});

it.each([
  { displayName: 'Gorgoneion', cardName: 'Gorgoneion', id: 'gorgoneion', secondConsole: 'Repair Drones', secondId: 'repair-drones' },
  { displayName: 'base Capybara', cardName: 'Capybara', id: 'capybara-small', secondConsole: 'Water Reclimator', secondId: 'water-reclimator' },
] as const)('lets the GM charge $displayName Jump Drive alongside another console within two charges', async ({ cardName, id, secondConsole, secondId }) => {
  const user = userEvent.setup();
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...session,
    smallShipStates: {
      ...session.smallShipStates,
      [id]: {
        id, hostShipId: 'aegis', dockingRevision: 1, population: id === 'gorgoneion' ? 1_000 : 2_000, unrest: 0,
        cycle: { step: 4, revision: 12, results: {}, charges: [], turn: 2, chargingSkipped: false },
      },
    },
  } as never);
  render(<SmallShipOperations />);

  const craft = screen.getByRole('region', { name: `${cardName} small-ship operations` });
  const jumpDrive = within(craft).getByRole('checkbox', { name: 'Jump Drive' });
  const second = within(craft).getByRole('checkbox', { name: secondConsole });
  await user.click(jumpDrive);
  await user.click(second);

  for (const choice of within(craft).getAllByRole('checkbox')) {
    if (choice === jumpDrive || choice === second) expect(choice).toBeEnabled();
    else expect(choice).toBeDisabled();
  }

  await user.click(within(craft).getByRole('button', { name: 'Charge selected consoles' }));
  await waitFor(() => expect(maintenance()).toEqual([sentCharge(id, 12, ['jump-drive', secondId])]));
});

it('keeps the base Capybara Jump Drive selector unavailable when the expansion ship is active', () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...session,
    expansion: 'capybara', capybaraEnabled: true,
    smallShipStates: {
      ...session.smallShipStates,
      'capybara-small': {
        id: 'capybara-small', hostShipId: 'aegis', dockingRevision: 1, population: 2_000, unrest: 0,
        cycle: { step: 4, revision: 12, results: {}, charges: [], turn: 2 },
      },
    },
  } as never);
  render(<SmallShipOperations />);

  const capybara = screen.getByRole('region', { name: 'Capybara small-ship operations' });
  expect(within(capybara).getByText(/unavailable.*expansion Capybara uses the full-ship rules/i)).toBeVisible();
  expect(within(capybara).queryByRole('checkbox', { name: 'Jump Drive' })).not.toBeInTheDocument();
});

it('sends an undock on the panel command transport for the active GM instance (#523)', async () => {
  const user = userEvent.setup();
  useSessionStore.setState({
    me: { uid: 'gm1', sessionId: 's1', role: 'gm' } as never,
    gmInstance: { id: 'bridge', sessionId: 's1', uid: 'gm1' } as never,
  });
  render(<SmallShipOperations />);

  const gorgoneion = screen.getByRole('region', { name: 'Gorgoneion small-ship operations' });
  await user.click(within(gorgoneion).getByRole('button', { name: 'Undock after cycle' }));

  await waitFor(() => expect(transport.calls).toEqual([{ callable: 'setSmallShipDocking', payload: {
    sessionId: 's1', smallShipId: 'gorgoneion', hostShipId: null, docked: false,
    expectedRevision: 1, requestId: expect.any(String), instanceId: 'bridge',
  } }]));
});

it('shows a client guard error\'s own instruction when a small-ship command is refused (#540)', async () => {
  const user = userEvent.setup();
  transport.handle(() => { throw new ClientGuardError('Reconnect before operating a small ship.'); });
  render(<SmallShipOperations />);

  const gorgoneion = screen.getByRole('region', { name: 'Gorgoneion small-ship operations' });
  await user.click(within(gorgoneion).getByRole('button', { name: /Begin small-ship cycle/i }));

  expect(await within(gorgoneion).findByRole('alert')).toHaveTextContent('Reconnect before operating a small ship.');
});

it('shows safe fallback copy, never the raw text, for an unexpected engine error (#540)', async () => {
  const user = userEvent.setup();
  transport.handle(() => { throw new TypeError("Cannot read properties of undefined (reading 'cycle')"); });
  render(<SmallShipOperations />);

  const gorgoneion = screen.getByRole('region', { name: 'Gorgoneion small-ship operations' });
  await user.click(within(gorgoneion).getByRole('button', { name: /Begin small-ship cycle/i }));

  const alert = await within(gorgoneion).findByRole('alert');
  expect(alert).toHaveTextContent(commandErrorGuidance('unknown'));
  expect(alert).not.toHaveTextContent(/Cannot read properties/);
});

// #681 round 4: the mutiny lock names the facilitator, like every server mutiny refusal.
it('tells the crew a mutinous craft waits for the facilitator to install a new captain', () => {
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({
    ...session,
    smallShipStates: {
      ...session.smallShipStates,
      gorgoneion: {
        ...session.smallShipStates!.gorgoneion!,
        unrest: 8,
        mutiny: { status: 'active', revision: 1, triggerUnrest: 8, triggeredAt: 'now' },
      },
    },
  });

  render(<SmallShipOperations />);
  const gorgoneion = screen.getByRole('region', { name: 'Gorgoneion small-ship operations' });
  expect(within(gorgoneion).getByText(
    'Mutiny lock // ordinary operations remain unavailable until the facilitator installs a new captain.')).toBeVisible();
  expect(gorgoneion.textContent).not.toMatch(/\bGM\b/);
});
