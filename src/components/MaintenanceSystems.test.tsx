import { beforeEach, expect, it, vi } from 'vitest';
import { act, render as renderView, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MaintenanceSystems from './MaintenanceSystems';
import DioneVipCards from './DioneVipCards';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession, Player } from '@/types/game';
import type { ReactElement, ReactNode } from 'react';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
const vipHandSubscription = vi.hoisted(() => vi.fn((_sessionId: string, _uid: string, onCards: (value: unknown) => void) => {
  onCards({ sessionId: 's1', ownerUid: 'u1', revision: 0, cards: [] });
  return () => undefined;
}));
const connectedPlayersSubscription = vi.hoisted(() => vi.fn((_sessionId: string, onPlayers: (value: readonly Player[]) => void) => {
  onPlayers([]);
  return () => undefined;
}));
vi.mock('@/lib/firestore', () => ({
  subscribeVipCards: vipHandSubscription,
  subscribeConnectedPlayers: connectedPlayersSubscription,
}));
// A whole Team Phase clock far in the future, as the server stores it: a player's maintenance closes with
// the Team deadline and fails closed without a readable clock (#679, #617 round 4).
const session: GameSession = { id: 's1', name: 'Test', joinCode: 'TEST', phase: 'active', ownerUid: 'u1', createdAt: '', updatedAt: '',
  turnPhase: { turn: 1, teamPhaseEndsAt: '2999-01-01T00:10:00.000Z', openAirspaceEndsAt: '2999-01-01T00:25:00.000Z',
    airspace: { state: 'restricted', tickerActive: true, pressAccess: false } } };
const me: Player = { uid: 'u1', sessionId: 's1', displayName: 'Engineer', role: 'player', seatId: null, activeConsoleRoleId: 'admiral', joinedAt: '' };
let transport: InMemoryCommandTransport;
let sentFrom = 0;
/** Damage results the in-memory server deals in order; each reply is bound to its request and ship. */
let damageResults: Record<string, unknown>[] = [];
const DEFAULT_DRAW = { destroyed: false, card: { card: '2♥', systemId: 'reactor', systemName: 'Reactor' }, recycled: false };
function damageReply(callable: string, payload: Readonly<Record<string, unknown>>) {
  const result = callable === 'addShipDamage' ? damageResults.shift() ?? DEFAULT_DRAW : { repaired: true };
  return { ...result, vesselId: payload.shipId, idempotencyKey: payload.requestId };
}
/** Damage commands that reached the in-memory server. */
function sentDamage(callable: 'addShipDamage' | 'repairAllShipDamage') {
  return transport.calls.filter(call => call.callable === callable).map(call => call.payload);
}
function render(ui: ReactElement) {
  const client = createCommandClient(transport);
  return renderView(ui, { wrapper: ({ children }: { children: ReactNode }) =>
    <CommandClientContext.Provider value={client}>{children}</CommandClientContext.Provider> });
}
/** Maintenance payloads that reached the in-memory server since the last clear. */
function sentRuns() {
  return transport.calls.slice(sentFrom).filter(call => call.callable === 'runMaintenance').map(call => call.payload);
}
function clearSent() { sentFrom = transport.calls.length; }
function runPayload(shipId: string, action: string, expectedRevision: number, choices: Record<string, unknown> = {}, consoleRoleId?: string) {
  return { sessionId: 's1', shipId, action, expectedRevision, requestId: expect.any(String), ...choices,
    ...(consoleRoleId ? { consoleRoleId } : {}) };
}
beforeEach(() => {
  useSessionStore.setState({ session, me, connection: 'live', sessionSnapshotFreshness: 'server', gmInstance: null });
  // The in-memory server commits each maintenance request and echoes its identity.
  transport = createInMemoryCommandTransport((callable, payload) =>
    callable === 'addShipDamage' || callable === 'repairAllShipDamage'
      ? damageReply(callable, payload)
      // VIP card replies bind through the vessel envelope's idempotency key.
      : { status: 'committed', ...payload, vesselId: payload.shipId ?? 'dione', idempotencyKey: payload.requestId });
  sentFrom = 0;
  damageResults = [];
});
it.each(['aegis', 'capybara'])('keeps %s controls visible and only unlocks the current step', async shipId => {
  render(<MaintenanceSystems name={shipId} shipId={shipId} systems={[]} renderSystem={() => null} rations={null} />);
  expect(screen.getByRole('button', { name: 'Check storage' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Proceed with rations' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'End maintenance cycle' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Begin Maintenance Cycle: Cycle 1' }));
  expect(sentRuns()).toEqual([]);
  const confirm = screen.getByRole('button', { name: 'ARE YOU SURE?' });
  expect(confirm).toHaveStyle({ color: 'var(--cic-danger)', borderColor: 'var(--cic-danger)' });
  await userEvent.click(confirm);
  expect(sentRuns()).toContainEqual(runPayload(shipId, 'begin', 0, {}, undefined));
  act(() => useSessionStore.setState({ session: { ...session, maintenanceCycles: { [shipId]: { step: 1, revision: 1, results: {}, charges: [], refuelled: [] } } } }));
  expect(screen.getByRole('button', { name: 'Check storage' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Begin Maintenance Cycle: Cycle 1' })).toBeDisabled();
  expect(screen.getByRole('combobox', { name: 'Food ration level' })).toBeDisabled();
  clearSent();
  await userEvent.click(screen.getByRole('button', { name: 'Check storage' }));
  expect(sentRuns()).toContainEqual(runPayload(shipId, 'storage', 1, {}, undefined));
});
it('keeps completed maintenance locked until the GM advances the turn', () => {
  useSessionStore.setState({ session: {
    ...session,
    currentTurn: 4,
    maintenanceCycles: { aegis: {
      step: 0, revision: 8, turn: 4, results: { '7': 'Maintenance cycle complete.' },
      charges: [], refuelled: [], completedAt: '2026-09-06T12:04:00.000Z',
    } },
  } });
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);

  expect(screen.getByRole('button', { name: 'Begin Maintenance Cycle: Cycle 4' })).toBeDisabled();

  act(() => useSessionStore.setState({ session: { ...useSessionStore.getState().session!, currentTurn: 5 } }));
  expect(screen.getByRole('button', { name: 'Begin Maintenance Cycle: Cycle 5' })).toBeEnabled();
});

it('shows the authoritative environmental check at maintenance start', () => {
  useSessionStore.setState({ session: {
    ...session,
    maintenanceCycles: { aegis: {
      step: 1, revision: 1, turn: 1,
      results: { '0': 'Ion Nebula: rolled 3 (3+ causes damage); Fighter Bay Alpha damaged.' },
      charges: [], refuelled: [],
    } },
  } });

  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);

  expect(screen.getByRole('status')).toHaveTextContent(
    'Ion Nebula: rolled 3 (3+ causes damage); Fighter Bay Alpha damaged.',
  );
});

it('holds player maintenance controls during Turn 0 while GM setup is underway', () => {
  useSessionStore.setState({ session: { ...session, currentTurn: 0 } });
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);

  expect(screen.getByRole('button', { name: 'Begin Maintenance Cycle: Cycle 0' })).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Maintenance begins on Cycle 1');
});
it('presents every maintenance command as a boxed CIC action', () => {
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);

  for (const button of screen.getAllByRole('button')) {
    expect(button).toHaveClass('cic-action-button');
    expect(button).not.toHaveClass('cic-text-button');
  }
});

it('does not rebuild maintenance modules for seat-only snapshots', () => {
  const renderSystem = vi.fn(() => <span key="reactor">Reactor module</span>);
  render(
    <MaintenanceSystems
      name="AEGIS"
      shipId="aegis"
      systems={[{ id: 'reactor', name: 'Reactor', timing: 5 }]}
      renderSystem={renderSystem}
      rations={null}
    />,
  );
  expect(renderSystem).toHaveBeenCalled();
  renderSystem.mockClear();

  act(() => useSessionStore.getState().setSeats([{
    id: 'seat-1', sessionId: 's1', label: 'Bridge', factionId: null,
    status: 'open', holderUid: null, claimedAt: null,
  }]));

  expect(renderSystem).not.toHaveBeenCalled();
});

it('sends separate ration choices and displays server results across remounts', async () => {
  useSessionStore.setState({ session: { ...session, maintenanceCycles: { aegis: { step: 2, revision: 2, results: { '1': 'Storage intact. No resources lost.' }, charges: [], refuelled: [] } } } });
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);
  expect(screen.getByText('Storage intact. No resources lost.')).toBeVisible();
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Food ration level' }), '1');
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Water ration level' }), '2');
  await userEvent.click(screen.getByRole('button', { name: 'Proceed with rations' }));
  expect(sentRuns()).toContainEqual(runPayload('aegis', 'rations', 2, { foodLevel: 1, waterLevel: 2 }, undefined));
});

it('keeps malformed Capybara survivor state rendered and locks ration submission', () => {
  useSessionStore.setState({ session: {
    ...session,
    shipSurvivors: { capybara: 20_001 },
    maintenanceCycles: { capybara: { step: 2, revision: 2, results: {}, charges: [], refuelled: [] } },
  } });
  render(<MaintenanceSystems name="Capybara" shipId="capybara" systems={[]}
    renderSystem={() => null} rations={null} />);

  expect(screen.getByRole('alert')).toHaveTextContent(/rations locked.*off the printed track/i);
  expect(screen.getByRole('button', { name: 'Proceed with rations' })).toBeDisabled();
});
it('shows Dione replacement costs at the crossed starred population and locks malformed state', async () => {
  useSessionStore.setState({ session: {
    ...session,
    shipSurvivors: { dione: 90_000 },
    maintenanceCycles: { dione: { step: 2, revision: 2, results: {}, charges: [], refuelled: [] } },
  } });
  const view = render(<MaintenanceSystems name="Dione" shipId="dione" systems={[]}
    renderSystem={() => null} rations={null} />);
  await userEvent.click(screen.getByRole('button', { name: 'Operations reference' }));
  expect(screen.getByText(/Food 0 \/ 5 \/ 11 \/ 16 \/\/ Water 0 \/ 5 \/ 10 \/ 13/)).toBeVisible();
  expect(screen.getByText(/70001-90000 survivors/)).toBeVisible();
  view.unmount();
  useSessionStore.setState({ session: { ...session, shipSurvivors: { dione: 100_001 },
    maintenanceCycles: { dione: { step: 2, revision: 2, results: {}, charges: [], refuelled: [] } } } });
  render(<MaintenanceSystems name="Dione" shipId="dione" systems={[]} renderSystem={() => null} rations={null} />);
  expect(screen.getByRole('alert')).toHaveTextContent(/rations locked.*off the printed track/i);
  expect(screen.getByRole('button', { name: 'Proceed with rations' })).toBeDisabled();
});

it('renders Dione production controls from live charges and resource state', async () => {
  useSessionStore.setState({ session: {
    ...session,
    shipResources: { dione: { ore: 0, fuel: 3, food: 13, water: 14, materials: 0, securityTeams: 2 } },
    shipDamage: { dione: { damagedSystemIds: [], destroyed: false } },
    maintenanceCycles: { dione: { step: 6, revision: 3, results: { '5': 'Reactor powered up.' }, charges: ['hydroponics', 'water-reclamation'], refuelled: [] } },
  } });
  render(<MaintenanceSystems name="Dione" shipId="dione"
    systems={[
      { id: 'hydroponics', name: 'Hydroponics', timing: 5 },
      { id: 'water-reclamation', name: 'Water Reclamation', timing: 5 },
      { id: 'shuttle-bay', name: 'Shuttle Bay', timing: 6 },
    ]}
    renderSystem={() => null} rations={null} />);

  expect(screen.getByText(/Live stores: 13 food \/\/ 14 water/)).toBeVisible();
  const hydroponics = screen.getByRole('button', { name: 'Run Hydroponics' });
  const reclamation = screen.getByRole('button', { name: 'Run Water Reclamation' });
  expect(hydroponics).toBeEnabled();
  expect(reclamation).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Skip Hydroponics' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Skip Water Reclamation' })).toBeDisabled();
  await userEvent.click(hydroponics);
  expect(sentRuns()).toContainEqual(runPayload('dione', 'production', 3, { productionConsoleId: 'hydroponics' }, undefined));

  act(() => useSessionStore.setState({ session: {
    ...useSessionStore.getState().session!,
    shipResources: { dione: { ore: 0, fuel: 3, food: 16, water: 13, materials: 0, securityTeams: 2 } },
    maintenanceCycles: { dione: { step: 6, revision: 4, results: { '5': 'Hydroponics generated 3 food.' }, charges: ['water-reclamation'], refuelled: [] } },
  } }));
  expect(screen.getByRole('button', { name: 'Run Water Reclamation' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Run Hydroponics' })).toBeDisabled();

  act(() => useSessionStore.setState({ session: {
    ...useSessionStore.getState().session!,
    shipResources: { dione: { ore: 0, fuel: 3, food: 13, water: 0, materials: 0, securityTeams: 2 } },
    maintenanceCycles: { dione: { step: 6, revision: 5, results: { '5': 'Water Reclamation skipped.' }, charges: ['hydroponics'], refuelled: [] } },
  } }));
  expect(screen.getByRole('button', { name: 'Run Hydroponics' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Skip Hydroponics' })).toBeDisabled();
});

it('renders the Dione VIP Lounge as a private step-5 action', async () => {
  useSessionStore.setState({ session: {
    ...session,
    currentTurn: 1,
    shipDamage: { dione: { damagedSystemIds: [], destroyed: false } },
    maintenanceCycles: { dione: { step: 5, revision: 3, results: {}, charges: ['vip-lounge'], refuelled: [] } },
  } });
  render(<DioneVipCards shipId="dione"
    cycle={{ step: 5, revision: 3, charges: ['vip-lounge'] }}
    damaged={false} />);

  expect(await screen.findByRole('button', { name: 'Draw private VIP card' })).toBeEnabled();
});

it('offers an owned VIP card on the open unrest check, showing dice and spending only by explicit action', async () => {
  vipHandSubscription.mockImplementationOnce((_sessionId: string, _uid: string, onCards: (value: unknown) => void) => {
    onCards({ sessionId: 's1', ownerUid: 'u1', revision: 3,
      cards: [{ id: 'party-deck', name: 'Party Deck', status: 'available' }] });
    return () => undefined;
  });
  useSessionStore.setState({ session: {
    ...session, currentTurn: 1,
    turnPhase: { turn: 1, teamPhaseEndsAt: '2999-09-13T00:00:00.000Z', openAirspaceEndsAt: '2999-09-14T00:00:00.000Z',
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false } },
    maintenanceCycles: { aegis: { step: 4, revision: 4, results: { '3': 'Rolled 1 + 1 + 15 = 17.' },
      charges: [], refuelled: [], rationBonus: 15, unrestRolls: [1, 1], unrestBeforeCheck: 7 } },
  } });
  render(<DioneVipCards shipId="aegis"
    cycle={{ step: 4, revision: 4, charges: [], unrestRolls: [1, 1], unrestBeforeCheck: 7 }}
    damaged={false} />);
  expect(await screen.findByText(/Die 1: 1.*Die 2: 1/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Discard card and reroll one die' })).toBeDisabled();
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'VIP card to discard' }), 'party-deck');
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Unrest die to reroll' }), '1');
  await userEvent.click(screen.getByRole('button', { name: 'Discard card and reroll one die' }));
  expect(transport.calls.filter(call => call.callable === 'rerollVipUnrest').map(call => call.payload)).toEqual([{
    sessionId: 's1', shipId: 'aegis', cardId: 'party-deck', dieIndex: 1, expectedRevision: 4, requestId: expect.any(String) }]);
});

it('shows normalised copy instead of the server text when a VIP card draw is refused', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: lounge rev 3 != 4'), { code: 'functions/permission-denied' });
  });
  useSessionStore.setState({ session: {
    ...session,
    currentTurn: 1,
    shipDamage: { dione: { damagedSystemIds: [], destroyed: false } },
    maintenanceCycles: { dione: { step: 5, revision: 3, results: {}, charges: ['vip-lounge'], refuelled: [] } },
  } });
  render(<DioneVipCards shipId="dione"
    cycle={{ step: 5, revision: 3, charges: ['vip-lounge'] }}
    damaged={false} />);

  await userEvent.click(await screen.findByRole('button', { name: 'Draw private VIP card' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('This command is not available to the current station.');
  expect(screen.getByRole('alert')).not.toHaveTextContent('raw server detail');
});

it('keeps an owned card available for Coordination transfer after maintenance advances', async () => {
  vipHandSubscription.mockImplementationOnce((_sessionId: string, _uid: string, onCards: (value: unknown) => void) => {
    onCards({ sessionId: 's1', ownerUid: 'u1', revision: 3, cards: [{ id: 'party-deck', name: 'Party Deck', status: 'available' }] });
    return () => undefined;
  });
  connectedPlayersSubscription.mockImplementationOnce((_sessionId: string, onPlayers: (value: readonly Player[]) => void) => {
    onPlayers([{ ...me, uid: 'u2', displayName: 'Recipient', activeConsoleRoleId: 'dione-president' }]);
    return () => undefined;
  });
  useSessionStore.setState({ session: {
    ...session,
    currentTurn: 1,
    turnPhase: {
      turn: 1, teamPhaseEndsAt: '2026-09-13T00:00:00.000Z', openAirspaceEndsAt: '2026-09-14T00:00:00.000Z',
      airspace: { state: 'lifted', tickerActive: false, pressAccess: true },
    },
    maintenanceCycles: { dione: { step: 6, revision: 3, results: {}, charges: [], refuelled: [] } },
  } });
  render(<DioneVipCards shipId="dione"
    cycle={{ step: 6, revision: 3, charges: [] }}
    damaged={false} />);

  expect(await screen.findByText('Transfer a VIP card')).toBeVisible();
  expect(screen.getByRole('option', { name: 'Party Deck' })).toBeVisible();
  expect(screen.getByRole('option', { name: 'Recipient' })).toBeVisible();
});

it('renders Capybara production controls with optional Scrap spending', async () => {
  useSessionStore.setState({ session: {
    ...session,
    shipResources: { capybara: { ore: 0, fuel: 3, food: 9, water: 4, materials: 0, securityTeams: 2, scrap: 2 } },
    shipDamage: { capybara: { damagedSystemIds: [], destroyed: false } },
    maintenanceCycles: { capybara: { step: 6, revision: 3, results: { '5': 'Reactor powered up.' }, charges: ['advanced-hydroponics', 'water-production'], refuelled: [] } },
  } });
  render(<MaintenanceSystems name="Capybara" shipId="capybara"
    systems={[
      { id: 'advanced-hydroponics', name: 'Advanced Hydroponics', timing: 5 },
      { id: 'water-production', name: 'Water Production', timing: 5 },
      { id: 'shuttle-bay', name: 'Shuttle Bay', timing: 6 },
    ]}
    renderSystem={() => null} rations={null} />);

  expect(screen.getByText(/Live stores: 9 food \/\/ 4 water \/\/ 0 materials \/\/ 0 ore \/\/ 3 fuel \/\/ 2 Scrap/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Run Advanced Hydroponics' })).toBeEnabled();
  expect(screen.getByRole('checkbox', { name: 'Spend 1 Scrap on Advanced Hydroponics' })).toBeEnabled();
  await userEvent.click(screen.getByRole('checkbox', { name: 'Spend 1 Scrap on Advanced Hydroponics' }));
  await userEvent.click(screen.getByRole('button', { name: 'Skip Advanced Hydroponics' }));
  expect(sentRuns()).toContainEqual(runPayload('capybara', 'production', 3, {
    productionConsoleId: 'advanced-hydroponics', productionMode: 'skip',
  }, undefined));
  clearSent();
  await userEvent.click(screen.getByRole('button', { name: 'Run Advanced Hydroponics' }));
  expect(sentRuns()).toContainEqual(runPayload('capybara', 'production', 3, {
    productionConsoleId: 'advanced-hydroponics', productionScrap: true,
  }, undefined));

  act(() => useSessionStore.setState({ session: {
    ...useSessionStore.getState().session!,
    shipResources: { capybara: { ore: 0, fuel: 3, food: 15, water: 10, materials: 0, securityTeams: 2, scrap: 0 } },
    maintenanceCycles: { capybara: { step: 6, revision: 4, results: { '5': 'Advanced Hydroponics generated 12 food.' }, charges: ['water-production'], refuelled: [] } },
  } }));
  expect(screen.getByRole('button', { name: 'Run Water Production' })).toBeEnabled();
  expect(screen.getByRole('checkbox', { name: 'Spend 1 Scrap on Water Production' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Skip Water Production' })).toBeEnabled();
});

it.each([
  ['icebreaker', ['hydroponics', 'water-reclamation', 'mining-drone-control']],
  ['shepherd', ['water-reclamation', 'advanced-hydroponics', 'advanced-hydroponics-ii']],
  ['quellon', ['hydroponics', 'water-production', 'water-production-ii']],
] as const)('exposes each charged %s production console as an independent action', (shipId, consoleIds) => {
  useSessionStore.setState({ session: {
    ...session,
    shipResources: { [shipId]: { ore: 12, fuel: 5, food: 20, water: 20, materials: 3, securityTeams: 2 } },
    shipDamage: { [shipId]: { damagedSystemIds: [], destroyed: false } },
    maintenanceCycles: { [shipId]: { step: 6, revision: 3, results: {}, charges: [...consoleIds], refuelled: [] } },
  } });
  render(<MaintenanceSystems name={shipId} shipId={shipId}
    systems={consoleIds.map(id => ({ id, name: id, timing: 5 as const }))}
    renderSystem={() => null} rations={null} />);

  for (const consoleId of consoleIds) {
    expect(screen.getByRole('button', { name: `Run ${consoleId}` })).toBeEnabled();
    expect(screen.getByRole('button', { name: `Skip ${consoleId}` })).toBeEnabled();
  }
});

it('submits a bounded ore amount for each Refinery 124 Fuel Refinery', async () => {
  const user = userEvent.setup();
  useSessionStore.setState({ session: {
    ...session,
    shipResources: { 'refinery-124': { ore: 12, fuel: 5, food: 9, water: 4, materials: 0, securityTeams: 6 } },
    shipDamage: { 'refinery-124': { damagedSystemIds: [], destroyed: false } },
    shipUpgrades: { 'refinery-124': ['fuel-refinery-ii'] },
    maintenanceCycles: { 'refinery-124': {
      step: 6, revision: 3, results: {}, charges: ['fuel-refinery', 'fuel-refinery-ii'], refuelled: [],
    } },
  } });
  render(<MaintenanceSystems name="Refinery 124" shipId="refinery-124"
    systems={[
      { id: 'fuel-refinery', name: 'Fuel Refinery', timing: 5 },
      { id: 'fuel-refinery-ii', name: 'Fuel Refinery II', timing: 5 },
    ]}
    renderSystem={() => null} rations={null} />);

  const firstAmount = screen.getByRole('spinbutton', { name: 'Fuel Refinery ore to refine' });
  const secondAmount = screen.getByRole('spinbutton', { name: 'Fuel Refinery II ore to refine' });
  expect(firstAmount).toHaveAttribute('max', '10');
  expect(secondAmount).toHaveAttribute('max', '15');
  await user.clear(firstAmount);
  await user.type(firstAmount, '10');
  await user.click(screen.getByRole('button', { name: 'Run Fuel Refinery' }));
  expect(sentRuns()).toContainEqual(runPayload('refinery-124', 'production', 3, {
    productionConsoleId: 'fuel-refinery', productionOreAmount: 10,
  }, undefined));
  expect(screen.getByRole('button', { name: 'Run Fuel Refinery II' })).toBeEnabled();
});

it('renders Capybara\'s single bay with exactly the two docked shuttle choices', async () => {
  useSessionStore.setState({ session: {
    ...session,
    shipResources: { capybara: { ore: 0, fuel: 3, food: 9, water: 4, materials: 0, securityTeams: 2, scrap: 3 } },
    shipDamage: { capybara: { damagedSystemIds: [], destroyed: false } },
    maintenanceCycles: { capybara: { step: 6, revision: 3, results: { '5': 'Reactor powered up.' }, charges: [], refuelled: [] } },
    shuttleDockings: [
      { shipId: 'capybara', shuttleId: 'macaw', dockedAt: 'SESSION START' },
      { shipId: 'capybara', shuttleId: 'boa', dockedAt: 'SESSION START' },
    ],
  } });
  render(<MaintenanceSystems name="Capybara" shipId="capybara"
    systems={[{ id: 'shuttle-bay', name: 'Shuttle Bay', timing: 6 }]}
    renderSystem={() => null} rations={null} />);

  const refuelling = screen.getByRole('combobox', { name: 'Shuttle Bay refuelling' });
  expect(refuelling).toBeEnabled();
  expect(within(refuelling).getAllByRole('option')).toHaveLength(3);
  expect(within(refuelling).getByRole('option', { name: 'S.A.N.S. Macaw' })).toBeVisible();
  expect(within(refuelling).getByRole('option', { name: 'S.A.N.S. Boa' })).toBeVisible();
  await userEvent.selectOptions(refuelling, 'boa');
  await userEvent.click(screen.getByRole('button', { name: 'Proceed with refuelling' }));
  expect(sentRuns()).toContainEqual(runPayload('capybara', 'bays', 3, { refuels: { 'shuttle-bay': 'boa' } }, undefined));
});

it('explains a damaged ordinary bay while allowing maintenance to continue', async () => {
  useSessionStore.setState({ session: {
    ...session,
    shipResources: { dione: { ore: 0, fuel: 3, food: 13, water: 14, materials: 0, securityTeams: 2 } },
    shipDamage: { dione: { damagedSystemIds: ['shuttle-bay'], destroyed: false } },
    maintenanceCycles: { dione: {
      step: 6, revision: 4, results: { '5': 'Reactor powered up.' }, charges: [], refuelled: [],
    } },
    shuttleDockings: [{ shipId: 'dione', shuttleId: 'iorgos', dockedAt: 'SESSION START' }],
  } });
  render(<MaintenanceSystems name="Dione" shipId="dione"
    systems={[{ id: 'shuttle-bay', name: 'Shuttle Bay', timing: 6 }]}
    renderSystem={() => null} rations={null} />);

  const refuelling = screen.getByRole('combobox', { name: 'Shuttle Bay refuelling' });
  expect(refuelling).toBeDisabled();
  expect(refuelling).toHaveAccessibleDescription(
    'Refuelling unavailable // Shuttle Bay is damaged. Continue maintenance without refuelling.',
  );
  expect(screen.getByText(
    'Refuelling unavailable // Shuttle Bay is damaged. Continue maintenance without refuelling.',
  )).toHaveAttribute('role', 'status');
  const proceed = screen.getByRole('button', { name: 'Proceed with refuelling' });
  expect(proceed).toBeEnabled();
  await userEvent.click(proceed);
  expect(sentRuns()).toContainEqual(runPayload('dione', 'bays', 4, { refuels: {} }, undefined));
});

it('offers AEGIS Shuttle Bay Zeta before Shuttle Bay Omega and clears the prior bay choice', async () => {
  useSessionStore.setState({ session: {
    ...session,
    shipResources: { aegis: { ore: 0, fuel: 4, food: 8, water: 6, materials: 1, securityTeams: 2 } },
    shipDamage: { aegis: { damagedSystemIds: [], destroyed: false } },
    maintenanceCycles: { aegis: {
      step: 6, revision: 3, results: { '5': 'Reactor powered up.' }, charges: [], refuelled: [],
    } },
    shuttleDockings: [
      { shipId: 'aegis', shuttleId: 'starlight', dockedAt: 'SESSION START' },
      { shipId: 'aegis', shuttleId: 'pallas', dockedAt: 'SESSION START' },
    ],
  } });
  render(<MaintenanceSystems name="AEGIS" shipId="aegis"
    systems={[
      { id: 'shuttle-bay-zeta', name: 'Shuttle Bay Zeta', timing: 6 },
      { id: 'shuttle-bay-omega', name: 'Shuttle Bay Omega', timing: 7 },
    ]}
    renderSystem={() => null} rations={null} />);

  await userEvent.click(screen.getByRole('button', { name: 'Operations reference' }));
  expect(screen.getByText(/6 Shuttle Bay Zeta \/\/ 7 Shuttle Bay Omega/)).toBeVisible();
  const zeta = screen.getByRole('combobox', { name: 'Shuttle Bay Zeta refuelling' });
  const lockedOmega = screen.getByRole('combobox', { name: 'Shuttle Bay Omega refuelling' });
  expect(zeta).toBeEnabled();
  expect(lockedOmega).toBeDisabled();
  await userEvent.selectOptions(zeta, 'starlight');
  await userEvent.click(within(zeta.closest('fieldset')!).getByRole('button', { name: 'Proceed with refuelling' }));
  expect(sentRuns()).toContainEqual(runPayload('aegis', 'bays', 3, {
    refuels: { 'shuttle-bay-zeta': 'starlight' },
  }, undefined));

  clearSent();
  act(() => useSessionStore.setState({ session: {
    ...useSessionStore.getState().session!,
    shipResources: { aegis: { ore: 0, fuel: 3, food: 8, water: 6, materials: 1, securityTeams: 2 } },
    maintenanceCycles: { aegis: {
      step: 7, revision: 4, results: { '5': 'Reactor powered up.', '6': 'Shuttle Bay Zeta complete.' },
      charges: [], refuelled: ['starlight'],
    } },
    shuttleFuelled: { starlight: true, pallas: false },
  } }));
  const lockedZeta = screen.getByRole('combobox', { name: 'Shuttle Bay Zeta refuelling' });
  const omega = screen.getByRole('combobox', { name: 'Shuttle Bay Omega refuelling' });
  expect(lockedZeta).toBeDisabled();
  expect(lockedZeta).toHaveValue('');
  expect(omega).toBeEnabled();
  expect(omega).toHaveValue('');
  await userEvent.selectOptions(omega, 'pallas');
  await userEvent.click(within(omega.closest('fieldset')!).getByRole('button', { name: 'Proceed with refuelling' }));
  expect(sentRuns()).toContainEqual(runPayload('aegis', 'bays', 4, {
    refuels: { 'shuttle-bay-omega': 'pallas' },
  }, undefined));
});

it('renders Scrap Refinery generate and conversion choices without conflating skip', async () => {
  useSessionStore.setState({ session: {
    ...session,
    shipResources: { capybara: { ore: 0, fuel: 3, food: 9, water: 4, materials: 0, securityTeams: 2, scrap: 2 } },
    shipDamage: { capybara: { damagedSystemIds: [], destroyed: false } },
    maintenanceCycles: { capybara: { step: 6, revision: 3, results: { '5': 'Reactor powered up.' }, charges: ['scrap-refinery'], refuelled: [] } },
  } });
  render(<MaintenanceSystems name="Capybara" shipId="capybara"
    systems={[{ id: 'scrap-refinery', name: 'Scrap Refinery', timing: 5 }]}
    renderSystem={() => null} rations={null} />);

  const generate = screen.getByRole('radio', { name: 'Generate 1 Scrap' });
  const spend = screen.getByRole('radio', { name: 'Spend 1 Scrap for 3 Materials' });
  expect(generate).toBeChecked();
  expect(spend).toBeEnabled();
  await userEvent.click(screen.getByRole('button', { name: 'Run Scrap Refinery' }));
  expect(sentRuns()).toContainEqual(runPayload('capybara', 'production', 3, {
    productionConsoleId: 'scrap-refinery',
  }, undefined));

  clearSent();
  await userEvent.click(spend);
  expect(spend).toBeChecked();
  expect(screen.getByRole('button', { name: 'Skip Scrap Refinery' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Run Scrap Refinery' }));
  expect(sentRuns()).toContainEqual(runPayload('capybara', 'production', 3, {
    productionConsoleId: 'scrap-refinery', productionScrap: true,
  }, undefined));
});

it('disables damaged consoles before reactor charge while preserving the damaged Jump Drive control', () => {
  useSessionStore.setState({ session: {
    ...session,
    maintenanceCycles: { aegis: { step: 5, revision: 5, results: {}, charges: [], refuelled: [] } },
    shipDamage: { aegis: { damagedSystemIds: ['construction-bay', 'jump-drive'], destroyed: false } },
  } });
  render(<MaintenanceSystems
    name="AEGIS"
    shipId="aegis"
    systems={[
      { id: 'construction-bay', name: 'Construction Bay', timing: 5 },
      { id: 'jump-drive', name: 'Jump Drive', timing: 'ftl' },
    ]}
    renderSystem={() => null}
    rations={null}
  />);

  expect(screen.getByLabelText('Construction Bay')).toBeDisabled();
  expect(screen.getByLabelText('Jump Drive')).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Power up reactor' })).toBeEnabled();
});

function renderReactor() {
  useSessionStore.setState({ session: {
    ...session,
    maintenanceCycles: { aegis: { step: 5, revision: 5, results: {}, charges: ['jump-drive'], refuelled: [] } },
  } });
  return render(<MaintenanceSystems name="AEGIS" shipId="aegis"
    systems={[{ id: 'jump-drive', name: 'Jump Drive', timing: 'ftl' }]}
    renderSystem={() => null} rations={null} />);
}

it('summarizes Reactor replacement before confirmation and submits only once while pending', async () => {
  let finish!: () => void;
  transport.handle((_callable, payload) => new Promise(resolve => { finish = () => resolve({ status: 'committed', ...payload }); }));
  renderReactor();
  await userEvent.click(screen.getByRole('checkbox', { name: /Jump Drive/ }));
  const power = screen.getByRole('button', { name: 'Power up reactor' });
  await userEvent.click(power);
  expect(sentRuns()).toEqual([]);
  expect(power).toHaveAccessibleName('ARE YOU SURE?');
  expect(power).toHaveAccessibleDescription('Charge: Jump Drive. Previous unused charges will be lost: Jump Drive.');
  expect(power).toHaveStyle({ color: 'var(--cic-danger)', borderColor: 'var(--cic-danger)' });
  await userEvent.dblClick(power);
  expect(sentRuns()).toEqual([runPayload('aegis', 'reactor', 5, { consoles: ['jump-drive'] }, undefined)]);
  expect(power).toBeDisabled();
  await act(async () => finish());
});

it('cancels Reactor confirmation with Cancel, Escape or blur without losing the selection', async () => {
  renderReactor();
  const selected = screen.getByRole('checkbox', { name: /Jump Drive/ });
  await userEvent.click(selected);
  const power = screen.getByRole('button', { name: 'Power up reactor' });
  await userEvent.click(power);
  await userEvent.tab();
  expect(screen.getByRole('button', { name: 'Cancel reactor power-up' })).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  expect(power).toHaveFocus();
  expect(power).toHaveAccessibleName('Power up reactor');
  await userEvent.keyboard('{Enter}{Escape}');
  expect(power).toHaveFocus();
  expect(power).toHaveAccessibleName('Power up reactor');
  await userEvent.click(power);
  await userEvent.tab({ shift: true });
  expect(power).toHaveAccessibleName('Power up reactor');
  expect(selected).toBeChecked();
  expect(sentRuns()).toEqual([]);
});

it('invalidates Reactor confirmation after a live revision change or route remount', async () => {
  const view = renderReactor();
  await userEvent.click(screen.getByRole('button', { name: 'Power up reactor' }));
  expect(screen.getByRole('status')).toHaveTextContent('No consoles selected.');
  act(() => useSessionStore.setState({ session: {
    ...useSessionStore.getState().session!,
    maintenanceCycles: { aegis: { step: 5, revision: 6, results: {}, charges: [], refuelled: [] } },
  } }));
  expect(screen.queryByRole('button', { name: 'ARE YOU SURE?' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Power up reactor' }));
  view.unmount();
  renderReactor();
  expect(screen.queryByRole('button', { name: 'ARE YOU SURE?' })).not.toBeInTheDocument();
  expect(sentRuns()).toEqual([]);
});

it.each(['aegis', 'capybara'])('lets only a GM assign damage beneath %s maintenance', async shipId => {
  const props = { name: shipId, shipId, systems: [], renderSystem: () => null, rations: null };
  const view = render(<MaintenanceSystems {...props} />);
  expect(screen.queryByRole('button', { name: 'Assign damage' })).not.toBeInTheDocument();
  act(() => useSessionStore.setState({ me: { ...me, role: 'gm' }, gmInstance: { id: 'gm1', uid: 'u1', sessionId: 's1', name: 'GM', deviceLabel: '', claimedAt: '' } }));
  const button = screen.getByRole('button', { name: 'Assign damage' });
  expect(screen.getByRole('button', { name: 'End maintenance cycle' }).compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await userEvent.click(button);
  expect(sentDamage('addShipDamage')).toEqual([{ sessionId: 's1', shipId, instanceId: 'gm1', expectedRevision: 0,
    requestId: expect.any(String) }]);
  act(() => useSessionStore.setState({ session: { ...session, shipDamage: { [shipId]: { damagedSystemIds: [], destroyed: true } } } }));
  expect(button).toBeDisabled();
  view.unmount();
});

it('notes the drawn card beside the GM control that applied damage', async () => {
  damageResults = [{
    destroyed: false,
    card: { card: '10♥', systemId: 'reactor', systemName: 'Reactor' },
    recycled: false,
  }];
  useSessionStore.setState({
    me: { ...me, role: 'gm' },
    gmInstance: { id: 'gm1', uid: 'u1', sessionId: 's1', name: 'GM', deviceLabel: '', claimedAt: '' },
  });
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);
  expect(screen.getByText('Roll 1d6. Below current unrest causes a riot: draw and apply 1 damage card.')).toBeVisible();

  await userEvent.click(screen.getByRole('button', { name: 'Assign damage' }));

  expect(await screen.findByRole('status')).toHaveTextContent('Damage applied // card 10♥ // Reactor damaged.');
});

it('asks for a facilitator ruling when Capybara has no damage cards left', async () => {
  transport.handle(() => {
    throw {
      code: 'functions/failed-precondition',
      message: 'server-only detail',
      details: { commandError: 'conflict', reason: 'capybara-damage-deck-exhausted' },
    };
  });
  useSessionStore.setState({
    me: { ...me, role: 'gm' },
    gmInstance: { id: 'gm1', uid: 'u1', sessionId: 's1', name: 'GM', deviceLabel: '', claimedAt: '' },
  });
  render(<MaintenanceSystems name="Capybara" shipId="capybara" systems={[]} renderSystem={() => null} rations={null} />);

  await userEvent.click(screen.getByRole('button', { name: 'Assign damage' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Capybara’s damage deck is exhausted. Ask the facilitator to rule on the next damage result.',
  );
  expect(screen.getByRole('alert')).not.toHaveTextContent('Refresh the live state and retry');
});

it('tells the GM to refresh when the ship changed before a damage draw committed', async () => {
  damageResults = [{ status: 'stale', shipId: 'aegis', currentRevision: 2 }];
  useSessionStore.setState({
    me: { ...me, role: 'gm' },
    gmInstance: { id: 'gm1', uid: 'u1', sessionId: 's1', name: 'GM', deviceLabel: '', claimedAt: '' },
  });
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);

  await userEvent.click(screen.getByRole('button', { name: 'Assign damage' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The live session changed before this command committed. Refresh the live state and retry.');
  expect(screen.queryByText(/Damage applied/)).not.toBeInTheDocument();
});

it('stacks GM-assigned damage outcomes without clearing the current log line', async () => {
  damageResults = [{
    destroyed: false,
    card: { card: '10♥', systemId: 'reactor', systemName: 'Reactor' },
    recycled: false,
  }, {
    destroyed: false,
    card: { card: 'Q♥', systemId: 'command', systemName: 'Command and Control' },
    recycled: false,
  }];
  useSessionStore.setState({
    me: { ...me, role: 'gm' },
    gmInstance: { id: 'gm1', uid: 'u1', sessionId: 's1', name: 'GM', deviceLabel: '', claimedAt: '' },
  });
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);

  await userEvent.click(screen.getByRole('button', { name: 'Assign damage' }));
  expect(await screen.findByText('Damage applied // card 10♥ // Reactor damaged.')).toBeVisible();

  await userEvent.click(screen.getByRole('button', { name: 'Assign damage' }));
  expect(await screen.findByText('Damage applied // card Q♥ // Command and Control damaged.')).toBeVisible();
  expect(screen.getByText('Damage applied // card 10♥ // Reactor damaged.')).toBeVisible();
});

it.each(['player', 'gm'] as const)('notes a maintenance-drawn card inside the damage-causing step for a %s', (role) => {
  useSessionStore.setState({
    session: { ...session, maintenanceCycles: { aegis: {
      step: 5,
      revision: 5,
      results: { '4': 'Rolled 1 against unrest 4. Riot: Fighter Bay Alpha damaged. Population 2000.' },
      charges: [],
      refuelled: [],
      damageDrawId: 'riot-draw',
    } } },
    me: { ...me, role },
  });
  render(<MaintenanceSystems
    name="AEGIS"
    shipId="aegis"
    systems={[]}
    renderSystem={() => null}
    rations={null}
    damageDraws={[{
      id: 'riot-draw', sessionId: 's1', shipId: 'aegis', type: 'ship-damage', card: 'A♥',
      systemId: 'fighter-bay-alpha', systemName: 'Fighter Bay Alpha', recycled: false,
      createdAt: '2026-09-06T12:00:00.000Z',
    }]}
  />);

  const riotStep = screen.getByText('Riot check').closest('li');
  expect(riotStep).not.toBeNull();
  expect(within(riotStep!).getByText('Damage card A♥ // Fighter Bay Alpha damaged.')).toBeVisible();
});

it('shows repair only to GMs and repairs a destroyed ship', async () => {
  useSessionStore.setState({ session: { ...session, shipDamage: { aegis: { damagedSystemIds: ['reactor'], destroyed: true } } } });
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);
  expect(screen.queryByRole('button', { name: 'Repair all damage' })).not.toBeInTheDocument();
  act(() => useSessionStore.setState({ me: { ...me, role: 'gm' },
    gmInstance: { id: 'gm1', uid: 'u1', sessionId: 's1', name: 'GM', deviceLabel: '', claimedAt: '' } }));
  await userEvent.click(screen.getByRole('button', { name: 'Repair all damage' }));
  expect(sentDamage('repairAllShipDamage')).toEqual([{ sessionId: 's1', shipId: 'aegis', instanceId: 'gm1',
    expectedRevision: 0, requestId: expect.any(String) }]);
});

it('offers rollback only to the GM and sends the current revision', async () => {
  const coordinationPhase = { turn: 1, teamPhaseEndsAt: '2026-09-09T16:00:00.000Z', openAirspaceEndsAt: '2026-09-09T16:40:00.000Z', airspace: { state: 'lifted' as const, tickerActive: true, pressAccess: false } };
  const teamPhase = { ...coordinationPhase, airspace: { ...coordinationPhase.airspace, state: 'restricted' as const } };
  useSessionStore.setState({ session: { ...session, currentTurn: 1, turnPhase: coordinationPhase, maintenanceCycles: { aegis: { step: 2, revision: 2, results: {}, charges: [], refuelled: [] } } } });
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);
  expect(screen.queryByRole('button', { name: 'Roll back maintenance step' })).not.toBeInTheDocument();
  act(() => useSessionStore.setState({ me: { ...me, role: 'gm' }, gmInstance: { id: 'gm1', uid: 'u1', sessionId: 's1', name: 'GM', deviceLabel: '', claimedAt: '' } }));
  const rollbackButton = screen.getByRole('button', { name: 'Roll back maintenance step' });
  expect(rollbackButton).toBeDisabled();
  expect(rollbackButton).toHaveAccessibleDescription('Roll back maintenance step is available only during Team Phase.');
  act(() => useSessionStore.setState({ session: { ...useSessionStore.getState().session!, turnPhase: teamPhase } }));
  expect(rollbackButton).toBeEnabled();
  await userEvent.click(rollbackButton);
  expect(transport.calls).toContainEqual({ callable: 'rollbackMaintenance',
    payload: { sessionId: 's1', shipId: 'aegis', expectedRevision: 2, instanceId: 'gm1', requestId: expect.any(String) } });
});

it('resets start confirmation when the ship or turn changes and on blur', async () => {
  const view = (shipId: string) => <MaintenanceSystems name={shipId} shipId={shipId} systems={[]} renderSystem={() => null} rations={null} />;
  const { rerender } = render(view('aegis'));
  await userEvent.click(screen.getByRole('button', { name: /Begin Maintenance/ }));
  rerender(view('capybara'));
  expect(screen.queryByRole('button', { name: 'ARE YOU SURE?' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /Begin Maintenance/ }));
  act(() => useSessionStore.setState({ session: { ...session, currentTurn: 2 } }));
  expect(screen.getByRole('button', { name: 'Begin Maintenance Cycle: Cycle 2' })).toBeEnabled();
  await userEvent.click(screen.getByRole('button', { name: /Begin Maintenance/ }));
  await userEvent.tab();
  expect(screen.queryByRole('button', { name: 'ARE YOU SURE?' })).not.toBeInTheDocument();
  expect(sentRuns()).toEqual([]);
});

it('keeps rations available for exact rescued-survivor counts between printed markers', () => {
  useSessionStore.setState({ session: { ...session, shipSurvivors: { aegis: 1750 },
    maintenanceCycles: { aegis: { step: 2, revision: 2, results: {}, charges: [], refuelled: [] } } } });
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('button', { name: 'Proceed with rations' })).toBeEnabled();
});

it('identifies maintenance checks as console-owned rolls and outcomes', () => {
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);
  expect(screen.getByRole('button', { name: 'Run unrest check' })).toHaveAccessibleDescription(
    /console rolls.*applies.*records.*do not roll/i,
  );
  expect(screen.getByRole('button', { name: 'Run riot check' })).toHaveAccessibleDescription(
    /console rolls.*applies.*records/i,
  );
  expect(sentRuns()).toEqual([]);
});


it('collapses the complete operations reference while contextual maintenance guidance stays visible', async () => {
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);
  expect(screen.queryByRole('complementary', { name: 'AEGIS maintenance reference' })).not.toBeInTheDocument();
  const toggle = screen.getByRole('button', { name: 'Operations reference' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('Select food and water rations separately. Add both bonuses to the roll in step 3.')).toBeVisible();
  expect(screen.getByText('Roll 2d6 plus both ration bonuses. Under 12 adds 2 unrest; otherwise under 20 adds 1 unrest.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Run riot check' })).toHaveAccessibleDescription(/console rolls.*applies.*records/i);
  await userEvent.click(toggle);
  const reference = screen.getByRole('complementary', { name: 'AEGIS maintenance reference' });
  expect(reference).toBeVisible();
  for (const label of ['Sequence', 'Rations', 'Unrest', 'Damage', 'Charging', 'Fuel expiry']) expect(within(reference).getByText(label)).toBeVisible();
  expect(reference).toHaveTextContent(/under 12 adds 2.*under 20 adds 1/i);
  expect(reference).toHaveTextContent(/shuttle fuel.*next cycle/i);
  await userEvent.click(toggle);
  expect(reference).not.toBeVisible();
  expect(sentRuns()).toEqual([]);
});

it('keeps reference access available offline and before gameplay begins', async () => {
  useSessionStore.setState({ session: { ...session, currentTurn: 0 }, connection: 'offline' });
  render(<MaintenanceSystems name="Dione" shipId="dione" systems={[]} renderSystem={() => null} rations={null} />);
  const toggle = screen.getByRole('button', { name: 'Operations reference' });
  expect(toggle).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Run unrest check' })).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Maintenance begins on Cycle 1');
  await userEvent.click(toggle);
  expect(screen.getByRole('complementary', { name: 'Dione maintenance reference' })).toBeVisible();
  expect(sentRuns()).toEqual([]);
});

it('updates reference facts without collapsing, but returns to closed for a different ship or session', async () => {
  const ui = (name: string, shipId: string) => <MaintenanceSystems name={name} shipId={shipId} systems={[]} renderSystem={() => null} rations={null} />;
  const view = render(ui('AEGIS', 'aegis'));
  await userEvent.click(screen.getByRole('button', { name: 'Operations reference' }));
  act(() => useSessionStore.setState({ session: { ...session, shipUpgrades: { aegis: ['reactor'] } } }));
  expect(screen.getByRole('button', { name: 'Operations reference' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('complementary', { name: 'AEGIS maintenance reference' })).toHaveTextContent('choose up to 6 consoles');
  view.rerender(ui('Dione', 'dione'));
  expect(screen.getByRole('button', { name: 'Operations reference' })).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(screen.getByRole('button', { name: 'Operations reference' }));
  act(() => useSessionStore.setState({ session: { ...session, id: 'new-session' } }));
  expect(screen.getByRole('button', { name: 'Operations reference' })).toHaveAttribute('aria-expanded', 'false');
});

it('shows normalised copy instead of the server text when a maintenance step is rejected', async () => {
  transport.handle(() => {
    throw Object.assign(new Error('raw server detail: revision 1 != 2'), { code: 'functions/permission-denied' });
  });
  useSessionStore.setState({ session: { ...session, maintenanceCycles: { aegis: { step: 1, revision: 1, results: {}, charges: [], refuelled: [] } } } });
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);

  await userEvent.click(screen.getByRole('button', { name: 'Check storage' }));

  expect(await screen.findByText('This command is not available to the current station.')).toBeVisible();
  expect(screen.queryByText(/raw server detail/)).not.toBeInTheDocument();
});

// #617 round 4: a player's Team action closes with the Team deadline on the server clock (#679).
// During a Coordination Wolf attack the airspace stays restricted, so the stored airspace alone
// would leave these controls open. The console counts the deadline on the session's server-time
// floor and says why beside the controls.
function coordinationWolfAttackSession(overrides: Partial<GameSession> = {}): GameSession {
  const now = Date.now();
  // This device still reads 30 s of Team time; the server last wrote the session 90 s ahead.
  return {
    ...session,
    currentTurn: 1,
    updatedAt: new Date(now + 90_000).toISOString(),
    turnPhase: {
      turn: 1, teamPhaseEndsAt: new Date(now + 30_000).toISOString(),
      openAirspaceEndsAt: new Date(now + 600_000).toISOString(),
      airspace: { state: 'restricted', tickerActive: true, pressAccess: false },
    },
    ...overrides,
  };
}

it('closes the maintenance steps when Team time ends on the server-time floor during a Wolf attack (#617)', () => {
  useSessionStore.setState({ session: coordinationWolfAttackSession({
    maintenanceCycles: { aegis: { step: 1, revision: 1, turn: 1, results: {}, charges: [], refuelled: [] } },
  }) });
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);
  const check = screen.getByRole('button', { name: 'Check storage' });
  expect(check).toBeDisabled();
  expect(screen.getByText('Team Time ended // Maintenance is only available during Team Phase. Wait for the next cycle.')).toBeVisible();
  // #617 round 5 (review C-N5): the notice describes the control it closes.
  expect(check).toHaveAccessibleDescription('Team Time ended // Maintenance is only available during Team Phase. Wait for the next cycle.');
});

it('closes the Dione VIP draw when Team time ends on the server-time floor during a Wolf attack (#617)', async () => {
  useSessionStore.setState({ session: coordinationWolfAttackSession({
    shipDamage: { dione: { damagedSystemIds: [], destroyed: false } },
    maintenanceCycles: { dione: { step: 5, revision: 3, results: {}, charges: ['vip-lounge'], refuelled: [] } },
  }) });
  render(<DioneVipCards shipId="dione" cycle={{ step: 5, revision: 3, charges: ['vip-lounge'] }} damaged={false} />);
  const draw = await screen.findByRole('button', { name: 'Draw private VIP card' });
  expect(draw).toBeDisabled();
  expect(screen.getByText('Team Time ended // VIP draws and rerolls are only available during Team Phase. Wait for the next cycle.')).toBeVisible();
  // #617 round 5 (review C-N5): the notice describes the control it closes.
  expect(draw).toHaveAccessibleDescription('Team Time ended // VIP draws and rerolls are only available during Team Phase. Wait for the next cycle.');
});

// #617 round 5 (review C-S2): facilitator corrections keep their timing after Team Time ends.
it('keeps the facilitator\'s maintenance step open after Team Time ends (#617)', () => {
  useSessionStore.setState({ me: { ...me, role: 'gm' }, session: coordinationWolfAttackSession({
    maintenanceCycles: { aegis: { step: 1, revision: 1, turn: 1, results: {}, charges: [], refuelled: [] } },
  }) });
  render(<MaintenanceSystems name="AEGIS" shipId="aegis" systems={[]} renderSystem={() => null} rations={null} />);
  expect(screen.getByRole('button', { name: 'Check storage' })).toBeEnabled();
  expect(screen.queryByText(/Team Time ended/)).not.toBeInTheDocument();
});

it('keeps the facilitator\'s Dione VIP draw open after Team Time ends (#617)', async () => {
  useSessionStore.setState({ me: { ...me, role: 'gm' }, session: coordinationWolfAttackSession({
    shipDamage: { dione: { damagedSystemIds: [], destroyed: false } },
    maintenanceCycles: { dione: { step: 5, revision: 3, results: {}, charges: ['vip-lounge'], refuelled: [] } },
  }) });
  render(<DioneVipCards shipId="dione" cycle={{ step: 5, revision: 3, charges: ['vip-lounge'] }} damaged={false} />);
  expect(await screen.findByRole('button', { name: 'Draw private VIP card' })).toBeEnabled();
});

// #617 round 6 (review R5-S1): the VIP unrest reroll closes with the Team deadline like the draw,
// and the closed-window notice describes it.
it('closes the VIP unrest reroll when Team Time ends on the server-time floor during a Wolf attack (#617)', async () => {
  vipHandSubscription.mockImplementationOnce((_sessionId: string, _uid: string, onCards: (value: unknown) => void) => {
    onCards({ sessionId: 's1', ownerUid: 'u1', revision: 3,
      cards: [{ id: 'party-deck', name: 'Party Deck', status: 'available' }] });
    return () => undefined;
  });
  useSessionStore.setState({ session: coordinationWolfAttackSession({
    maintenanceCycles: { aegis: { step: 4, revision: 4, turn: 1, results: { '3': 'Rolled 1 + 1 + 15 = 17.' },
      charges: [], refuelled: [], rationBonus: 15, unrestRolls: [1, 1], unrestBeforeCheck: 7 } },
  }) });
  render(<DioneVipCards shipId="aegis"
    cycle={{ step: 4, revision: 4, charges: [], unrestRolls: [1, 1], unrestBeforeCheck: 7 }}
    damaged={false} />);
  await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'VIP card to discard' }), 'party-deck');
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Unrest die to reroll' }), '1');
  const reroll = screen.getByRole('button', { name: 'Discard card and reroll one die' });
  expect(reroll).toBeDisabled();
  expect(reroll).toHaveAccessibleDescription('Team Time ended // VIP draws and rerolls are only available during Team Phase. Wait for the next cycle.');
  await userEvent.click(reroll);
  expect(transport.calls.filter(call => call.callable === 'rerollVipUnrest')).toEqual([]);
});
