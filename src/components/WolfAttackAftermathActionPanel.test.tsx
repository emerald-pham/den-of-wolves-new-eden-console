import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import type { WolfAttackMemberView } from '@/types/game';

const mocks = vi.hoisted(() => ({ subscribe: vi.fn() }));
vi.mock('@/lib/firestore', () => ({ subscribeWolfAttackMemberView: mocks.subscribe }));

import WolfAttackAftermathActionPanel from './WolfAttackAftermathActionPanel';
import { FLEET_PAUSE_AWAITING, pursuitEmergencyPause } from '@/test/pursuitEmergencyPause';

let transport: InMemoryCommandTransport;

function renderPanel(operator: Parameters<typeof WolfAttackAftermathActionPanel>[0]['operator']) {
  return render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <WolfAttackAftermathActionPanel operator={operator} />
  </CommandClientContext.Provider>);
}

async function expectSent(choice: Readonly<Record<string, unknown>>) {
  await waitFor(() => expect(transport.calls).toContainEqual({ callable: 'resolveWolfAttackAftermath',
    payload: { sessionId: 's1', requestId: expect.any(String), ...choice } }));
}

let publish: ((view: WolfAttackMemberView | null) => void) | undefined;
const member: WolfAttackMemberView = {
  type: 'wolf-attack-member-view', schemaVersion: 1, sessionId: 's1', attackId: 'attack-7',
  turn: 7, revision: 4, status: 'resolved', phase: 'active', currentStep: 'resolved', range: null,
  deadlineAt: '2026-10-04T10:00:00.000Z', serverTime: '2026-10-04T09:59:00.000Z', visibility: 'members',
  redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'],
  results: [{ range: 'boarding', sourceId: 'wolf-attack-damage', targetId: 'aegis', bearing: null,
    contactReference: 'AEGIS damage record', effect: 'Wolf attack applies 3 damage to AEGIS',
    outcome: { damage: 3, destroyed: false, populationLoss: 500 }, serverTime: '2026-10-04T09:59:00.000Z' }],
};

function installIdentity(replacementRoleId: string | null, assignedRoleId = 'admiral', activeConsoleRoleId: string | null = null) {
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'gm',
    createdAt: '', updatedAt: '', currentTurn: 7, activeVesselIds: ['aegis', 'capybara'], capybaraEnabled: true } as never,
  { uid: 'actor-1', sessionId: 's1', displayName: 'Operator', role: 'player', seatId: null, assignedRoleId,
    replacementRoleId, activeConsoleRoleId, joinedAt: '', fleetGroupId: 'fleet-1' } as never);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
}

beforeEach(() => {
  // The in-memory server commits each request and echoes its identity.
  transport = createInMemoryCommandTransport((_callable, payload) => ({ status: 'committed', mitigated: [], ...payload }));
  mocks.subscribe.mockReset().mockImplementation((_sessionId, callback) => { publish = callback; return vi.fn(); });
  installIdentity('doctor');
});
afterEach(() => { publish = undefined; });

it('lets the current Doctor choose only a damaged ship and submits that server-receipted choice', async () => {
  renderPanel('doctor');
  act(() => publish?.(member));

  const panel = screen.getByRole('region', { name: 'Doctor Medical Aid' });
  const target = within(panel).getByRole('checkbox', { name: /AEGIS.*500 population loss/i });
  fireEvent.click(target);
  fireEvent.click(within(panel).getByRole('button', { name: 'Record Medical Aid' }));

  await expectSent({ attackId: 'attack-7', action: 'doctor', selectedShipIds: ['aegis'] });
  expect(await within(panel).findByRole('status')).toHaveTextContent(/Medical Aid committed/i);
});

it('offers server-owned Salvage Drones only to the charged current Warrior', async () => {
  installIdentity('warrior-captain');
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, smallShipStates: { warrior: { id: 'warrior', hostShipId: 'aegis',
    dockingRevision: 1, population: 2_000, unrest: 0,
    cycle: { step: 5, revision: 2, results: {}, charges: ['salvage-drones'], turn: 7,
      rationBonus: 0, chargingSkipped: false } } } } as never);
  renderPanel('warrior');
  act(() => publish?.(member));
  fireEvent.click(screen.getByRole('button', { name: 'Resolve Salvage Drones' }));

  await expectSent({ attackId: 'attack-7', action: 'warrior-salvage' });
});

it('lets the current Macaw operator collect one threshold Scrap opportunity', async () => {
  installIdentity(null, 'capybara-captain', 'capybara-captain');
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, shuttleControl: { macaw: { shuttleId: 'macaw',
    ownerRoleId: 'capybara-captain', ownerUid: 'actor-1', holderUid: 'actor-1', revision: 1 } },
    shuttleDockings: [{ shuttleId: 'macaw', shipId: 'aegis', dockedAt: 'SESSION START' }] } as never);
  renderPanel({ shuttleId: 'macaw' });
  act(() => publish?.(member));
  fireEvent.click(screen.getByRole('button', { name: 'Collect Scrap from AEGIS' }));

  await expectSent({ attackId: 'attack-7', action: 'collect-scrap', shuttleId: 'macaw', targetShipId: 'aegis' });
});

function installMacawHolder(extra: Record<string, unknown>) {
  installIdentity(null, 'capybara-captain', 'capybara-captain');
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session,
    shuttleControl: { macaw: { shuttleId: 'macaw', ownerRoleId: 'capybara-captain',
      ownerUid: 'actor-1', holderUid: 'actor-1', revision: 1 } },
    ...extra } as never);
}

it('does not offer attack Scrap for a ship the current Macaw is not docked at', () => {
  installMacawHolder({ shuttleDockings: [{ shuttleId: 'macaw', shipId: 'capybara', dockedAt: 'SESSION START' }] });
  renderPanel({ shuttleId: 'macaw' });
  act(() => publish?.(member));

  expect(screen.queryByRole('region', { name: 'Macaw Scrap collection' })).not.toBeInTheDocument();
});

it('offers the Scrap from a destroyed threshold ship to the Macaw retained from it', async () => {
  installMacawHolder({ shuttleDockings: [], retainedShuttles: { macaw: { status: 'retained', shuttleId: 'macaw',
    ownerRoleId: 'capybara-captain', holderUid: 'actor-1', destroyedHostShipId: 'aegis',
    controlRevision: 1, retainedAt: '2026-10-04T09:59:00.000Z' } } });
  const destroyed = { ...member, results: member.results.map((result) => ({ ...result,
    outcome: { ...result.outcome, destroyed: true } })) };
  renderPanel({ shuttleId: 'macaw' });
  act(() => publish?.(destroyed));

  const collect = screen.getByRole('button', { name: 'Collect Scrap from AEGIS' });
  expect(collect).toBeEnabled();
  fireEvent.click(collect);
  await expectSent({ attackId: 'attack-7', action: 'collect-scrap', shuttleId: 'macaw', targetShipId: 'aegis' });
});

it('offers the current attack Scrap to the retained Macaw when its ship was destroyed after that attack', async () => {
  installMacawHolder({ shuttleDockings: [], retainedShuttles: { macaw: { status: 'retained', shuttleId: 'macaw',
    ownerRoleId: 'capybara-captain', holderUid: 'actor-1', destroyedHostShipId: 'aegis',
    controlRevision: 1, retainedAt: '2026-10-04T09:59:00.000Z' } },
  shipDamage: { aegis: { damagedSystemIds: [], destroyed: true } } });
  renderPanel({ shuttleId: 'macaw' });
  // The attack record still says AEGIS survived; the later destruction is in the session ship damage.
  act(() => publish?.(member));

  const collect = screen.getByRole('button', { name: 'Collect Scrap from AEGIS' });
  expect(collect).toBeEnabled();
  fireEvent.click(collect);
  await expectSent({ attackId: 'attack-7', action: 'collect-scrap', shuttleId: 'macaw', targetShipId: 'aegis' });
});

it('offers no Scrap from a destroyed ship to a Macaw retained from a different host', () => {
  installMacawHolder({ shuttleDockings: [], retainedShuttles: { macaw: { status: 'retained', shuttleId: 'macaw',
    ownerRoleId: 'capybara-captain', holderUid: 'actor-1', destroyedHostShipId: 'dione',
    controlRevision: 1, retainedAt: '2026-10-04T09:59:00.000Z' } } });
  const destroyed = { ...member, results: member.results.map((result) => ({ ...result,
    outcome: { ...result.outcome, destroyed: true } })) };
  renderPanel({ shuttleId: 'macaw' });
  act(() => publish?.(destroyed));

  expect(screen.queryByRole('region', { name: 'Macaw Scrap collection' })).not.toBeInTheDocument();
});

it('offers no pickup for a ship below the three-damage threshold', () => {
  installMacawHolder({ shuttleDockings: [{ shuttleId: 'macaw', shipId: 'aegis', dockedAt: 'SESSION START' }] });
  const belowThreshold = { ...member, results: member.results.map((result) => ({ ...result,
    outcome: { ...result.outcome, damage: 2 } })) };
  renderPanel({ shuttleId: 'macaw' });
  act(() => publish?.(belowThreshold));

  expect(screen.queryByRole('region', { name: 'Macaw Scrap collection' })).not.toBeInTheDocument();
});

it('holds a carried pickup while a later attack holds the fleet, then collects it once and hides it', async () => {
  installMacawHolder({ shuttleDockings: [{ shuttleId: 'macaw', shipId: 'aegis', dockedAt: 'SESSION START' }],
    attackScrapPickups: { aegis: [{ attackId: 'attack-6', turn: 6, destroyed: false }] } });
  transport.handle((_callable, payload) => ({ status: 'committed', ...payload, scrapGained: 1 }));
  const laterAttackInProgress = { ...member, attackId: 'attack-8', turn: 8, status: 'declared' as const,
    currentStep: 'targeting' as const, results: [] };
  renderPanel({ shuttleId: 'macaw' });
  act(() => publish?.(laterAttackInProgress));

  // The server refuses carried Scrap while a Wolf attack holds the fleet.
  const panel = screen.getByRole('region', { name: 'Macaw Scrap collection' });
  expect(within(panel).getByText(/AEGIS \/\/ cycle 6 attack \/\/ 1 Scrap pickup/)).toBeInTheDocument();
  expect(within(panel).getByText(/held until the current Wolf attack resolves/i)).toBeInTheDocument();
  expect(within(panel).queryByRole('button', { name: /Collect Scrap/ })).not.toBeInTheDocument();
  expect(transport.calls).toEqual([]);

  act(() => publish?.({ ...laterAttackInProgress, status: 'resolved', currentStep: 'resolved' }));
  fireEvent.click(within(panel).getByRole('button', { name: 'Collect Scrap from AEGIS (cycle 6 attack)' }));
  await expectSent({ attackId: 'attack-6', action: 'collect-scrap', shuttleId: 'macaw', targetShipId: 'aegis' });
  expect(await within(panel).findByRole('status')).toHaveTextContent('Macaw collected 1 Scrap from AEGIS.');

  const session = useSessionStore.getState().session!;
  act(() => useSessionStore.getState().setSession({ ...session, attackScrapPickups: {} } as never));
  expect(screen.queryByRole('button', { name: /Collect Scrap from AEGIS/ })).not.toBeInTheDocument();
});

it('offers both an earlier carried pickup and the current attack pickup at the same ship', () => {
  installMacawHolder({ shuttleDockings: [{ shuttleId: 'macaw', shipId: 'aegis', dockedAt: 'SESSION START' }],
    attackScrapPickups: { aegis: [{ attackId: 'attack-6', turn: 6, destroyed: false }] } });
  renderPanel({ shuttleId: 'macaw' });
  act(() => publish?.(member));

  const panel = screen.getByRole('region', { name: 'Macaw Scrap collection' });
  expect(within(panel).getByRole('button', { name: 'Collect Scrap from AEGIS' })).toBeEnabled();
  expect(within(panel).getByRole('button', { name: 'Collect Scrap from AEGIS (cycle 6 attack)' })).toBeEnabled();
});

it('does not offer a carried pickup at a ship the Macaw is not docked at', () => {
  installMacawHolder({ shuttleDockings: [{ shuttleId: 'macaw', shipId: 'capybara', dockedAt: 'SESSION START' }],
    attackScrapPickups: { aegis: [{ attackId: 'attack-6', turn: 6, destroyed: false }] } });
  renderPanel({ shuttleId: 'macaw' });
  act(() => publish?.(member));

  expect(screen.queryByRole('region', { name: 'Macaw Scrap collection' })).not.toBeInTheDocument();
});

it('treats a carried pickup as destroyed-status when its ship is destroyed even if the ledger still says otherwise', () => {
  installMacawHolder({ shuttleDockings: [], retainedShuttles: { macaw: { status: 'retained', shuttleId: 'macaw',
    ownerRoleId: 'capybara-captain', holderUid: 'actor-1', destroyedHostShipId: 'aegis',
    controlRevision: 1, retainedAt: '2026-10-04T09:59:00.000Z' } },
  shipDamage: { aegis: { damagedSystemIds: [], destroyed: true } },
  attackScrapPickups: { aegis: [{ attackId: 'attack-6', turn: 6, destroyed: false }] } });
  renderPanel({ shuttleId: 'macaw' });
  act(() => publish?.(member));

  const panel = screen.getByRole('region', { name: 'Macaw Scrap collection' });
  expect(within(panel).getByRole('button', { name: 'Collect Scrap from AEGIS (cycle 6 attack)' })).toBeEnabled();
});

it('shows normalised copy instead of the server text when the aftermath choice is rejected', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('attack-7 ledger revision 4 != 5 for uid actor-1'), { code: 'functions/failed-precondition' });
  });
  renderPanel('doctor');
  act(() => publish?.(member));

  const panel = screen.getByRole('region', { name: 'Doctor Medical Aid' });
  fireEvent.click(within(panel).getByRole('checkbox', { name: /AEGIS/ }));
  fireEvent.click(within(panel).getByRole('button', { name: 'Record Medical Aid' }));

  expect(await within(panel).findByRole('alert'))
    .toHaveTextContent('The command could not be completed. Refresh the live state and try again.');
  expect(within(panel).queryByText(/ledger revision/)).not.toBeInTheDocument();
});

it('reopens after an expired member’s listener is denied and offers the aftermath after the next accepted resume', () => {
  // A fake listener: a denied read reports no view and ends; it delivers nothing more.
  const listeners: Array<{ publish: (next: WolfAttackMemberView | null) => void; ended: boolean }> = [];
  mocks.subscribe.mockReset().mockImplementation((_sessionId, publish) => {
    const listener = { publish, ended: false };
    listeners.push(listener);
    return () => { listener.ended = true; };
  });
  const deliver = (next: WolfAttackMemberView | null) => listeners.filter((listener) => !listener.ended)
    .forEach((listener) => { listener.publish(next); if (next === null) listener.ended = true; });
  act(() => useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, connectionGeneration: 2 }));
  renderPanel('doctor');

  act(() => deliver(null));
  act(() => useSessionStore.getState().setMe({ ...useSessionStore.getState().me!, connectionGeneration: 3 }));
  act(() => deliver(member));

  const panel = screen.getByRole('region', { name: 'Doctor Medical Aid' });
  expect(within(panel).getByRole('checkbox', { name: /AEGIS.*500 population loss/i })).toBeInTheDocument();
});

// #645 round 3: aftermath choices name each ship by its printed name in capitals, never its id.
const refineryHit: WolfAttackMemberView = { ...member, results: [{ ...member.results[0]!, targetId: 'refinery-124',
  contactReference: 'REFINERY 124 damage record', effect: 'Wolf attack applies 3 damage to REFINERY 124' }] };

it('names the Doctor\'s damaged ship by its printed name', () => {
  renderPanel('doctor');
  act(() => publish?.(refineryHit));
  expect(within(screen.getByRole('region', { name: 'Doctor Medical Aid' }))
    .getByRole('checkbox', { name: 'REFINERY 124 // 500 population loss' })).toBeInTheDocument();
});

it('names the Scrap ships by their printed names', () => {
  installMacawHolder({ shuttleDockings: [{ shuttleId: 'macaw', shipId: 'refinery-124', dockedAt: 'SESSION START' }],
    activeVesselIds: ['aegis', 'capybara', 'refinery-124'],
    attackScrapPickups: { 'refinery-124': [{ attackId: 'attack-6', turn: 6, destroyed: false }] } });
  renderPanel({ shuttleId: 'macaw' });
  act(() => publish?.(refineryHit));
  const panel = screen.getByRole('region', { name: 'Macaw Scrap collection' });
  expect(within(panel).getByText('REFINERY 124 // cycle 6 attack // 1 Scrap pickup')).toBeInTheDocument();
  expect(within(panel).getByRole('button', { name: 'Collect Scrap from REFINERY 124 (cycle 6 attack)' })).toBeInTheDocument();
  expect(within(panel).getByText('REFINERY 124 // 3 damage // 1 Scrap opportunity')).toBeInTheDocument();
  expect(within(panel).getByRole('button', { name: 'Collect Scrap from REFINERY 124' })).toBeInTheDocument();
});

// #679 round 13: the server now pauses the Wolf attack aftermath for a pursuit emergency. A pickup
// stays collectable after the cycle advances, so the aftermath need not finish to resolve the
// emergency: each choice closes with the server's line beside it, and the exact retry of an
// uncertain choice (the same choice, which reuses its request) stays open.
const pauseFleet = () => act(() => useSessionStore.getState().setSession({
  ...useSessionStore.getState().session!, ...pursuitEmergencyPause(7),
} as never));

it('closes Doctor Medical Aid with the fleet pause reason while a pursuit emergency holds the fleet (#679)', () => {
  renderPanel('doctor');
  act(() => publish?.(member));
  pauseFleet();

  const panel = screen.getByRole('region', { name: 'Doctor Medical Aid' });
  fireEvent.click(within(panel).getByRole('checkbox', { name: /AEGIS/ }));
  const record = within(panel).getByRole('button', { name: 'Record Medical Aid' });
  expect(record).toBeDisabled();
  expect(record).toHaveAccessibleDescription(FLEET_PAUSE_AWAITING);
  expect(within(panel).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  fireEvent.click(record);
  expect(transport.calls).toEqual([]);
});

it('closes Warrior Salvage Drones with the fleet pause reason while a pursuit emergency holds the fleet (#679)', () => {
  installIdentity('warrior-captain');
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, ...pursuitEmergencyPause(7), smallShipStates: { warrior: {
    id: 'warrior', hostShipId: 'aegis', dockingRevision: 1, population: 2_000, unrest: 0,
    cycle: { step: 5, revision: 2, results: {}, charges: ['salvage-drones'], turn: 7,
      rationBonus: 0, chargingSkipped: false } } } } as never);
  renderPanel('warrior');
  act(() => publish?.(member));

  const resolve = screen.getByRole('button', { name: 'Resolve Salvage Drones' });
  expect(resolve).toBeDisabled();
  expect(resolve).toHaveAccessibleDescription(FLEET_PAUSE_AWAITING);
  fireEvent.click(resolve);
  expect(transport.calls).toEqual([]);
});

it('closes Macaw Scrap collection, current and carried, with the fleet pause reason while a pursuit emergency holds the fleet (#679)', () => {
  installMacawHolder({ ...pursuitEmergencyPause(7),
    shuttleDockings: [{ shuttleId: 'macaw', shipId: 'aegis', dockedAt: 'SESSION START' }],
    attackScrapPickups: { aegis: [{ attackId: 'attack-6', turn: 6, destroyed: false }] } });
  renderPanel({ shuttleId: 'macaw' });
  act(() => publish?.(member));

  const panel = screen.getByRole('region', { name: 'Macaw Scrap collection' });
  expect(within(panel).getByText(FLEET_PAUSE_AWAITING)).toBeVisible();
  for (const name of ['Collect Scrap from AEGIS', 'Collect Scrap from AEGIS (cycle 6 attack)']) {
    const collect = within(panel).getByRole('button', { name });
    expect(collect).toBeDisabled();
    expect(collect).toHaveAccessibleDescription(FLEET_PAUSE_AWAITING);
    fireEvent.click(collect);
  }
  expect(transport.calls).toEqual([]);
});

it('keeps the exact retry of an uncertain Medical Aid choice open while a pursuit emergency holds the fleet (#679)', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw transport detail'), { code: 'functions/unavailable' });
  });
  renderPanel('doctor');
  act(() => publish?.(member));
  const panel = screen.getByRole('region', { name: 'Doctor Medical Aid' });
  fireEvent.click(within(panel).getByRole('checkbox', { name: /AEGIS/ }));
  fireEvent.click(within(panel).getByRole('button', { name: 'Record Medical Aid' }));
  await within(panel).findByRole('alert');

  pauseFleet();
  transport.handle((_callable, payload) => ({ status: 'replayed', mitigated: [], ...payload }));
  const record = within(panel).getByRole('button', { name: 'Record Medical Aid' });
  expect(record).toBeEnabled();
  fireEvent.click(record);
  await waitFor(() => expect(transport.calls).toHaveLength(2));
  expect(transport.calls[1]).toEqual(transport.calls[0]);
});

// #679 round 14 (review R13-N3): only an unknown outcome keeps the choice open during the pause.
// After a confirmed refusal the server would refuse it again, so it closes with the pause line.
it('closes Medical Aid after a confirmed refusal while a pursuit emergency holds the fleet (#679)', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw transport detail'), { code: 'functions/failed-precondition' });
  });
  renderPanel('doctor');
  act(() => publish?.(member));
  const panel = screen.getByRole('region', { name: 'Doctor Medical Aid' });
  fireEvent.click(within(panel).getByRole('checkbox', { name: /AEGIS/ }));
  fireEvent.click(within(panel).getByRole('button', { name: 'Record Medical Aid' }));
  await within(panel).findByRole('alert');
  await waitFor(() => expect(within(panel).getByRole('button', { name: 'Record Medical Aid' })).toBeEnabled());

  pauseFleet();
  const record = within(panel).getByRole('button', { name: 'Record Medical Aid' });
  expect(record).toBeDisabled();
  expect(record).toHaveAccessibleDescription(expect.stringContaining(FLEET_PAUSE_AWAITING));
  fireEvent.click(record);
  expect(transport.calls).toHaveLength(1);
});

// #645 (0.6.1): the collection notice names the ship by its printed name, as the pickup line and button do.
it('names the ship Scrap was collected from by its printed name', async () => {
  installMacawHolder({ shuttleDockings: [{ shuttleId: 'macaw', shipId: 'refinery-124', dockedAt: 'SESSION START' }],
    attackScrapPickups: { 'refinery-124': [{ attackId: 'attack-6', turn: 6, destroyed: false }] } });
  transport.handle((_callable, payload) => ({ status: 'committed', ...payload, scrapGained: 1 }));
  renderPanel({ shuttleId: 'macaw' });
  act(() => publish?.({ ...member, attackId: 'attack-8', turn: 8, status: 'resolved' as const,
    currentStep: 'resolved' as const, results: [] }));

  const panel = screen.getByRole('region', { name: 'Macaw Scrap collection' });
  fireEvent.click(within(panel).getByRole('button', { name: 'Collect Scrap from REFINERY 124 (cycle 6 attack)' }));
  await expectSent({ attackId: 'attack-6', action: 'collect-scrap', shuttleId: 'macaw', targetShipId: 'refinery-124' });
  expect(await within(panel).findByRole('status')).toHaveTextContent('Macaw collected 1 Scrap from REFINERY 124.');
});
