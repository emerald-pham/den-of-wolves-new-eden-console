import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { createCommandClient, type CommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import { useSessionStore } from '@/store/useSessionStore';
import type { GameSession } from '@/types/game';

import AncientStationReactorPanel from './AncientStationReactorPanel';

let transport: InMemoryCommandTransport;
let commands: CommandClient;
let minted = 0;

function Commands({ children }: Readonly<{ children: ReactNode }>) {
  return <CommandClientContext.Provider value={commands}>{children}</CommandClientContext.Provider>;
}

const view = (change: Record<string, unknown> = {}) => ({
  type: 'ancient-station-reactor-view', sessionId: 's1', status: 'liberated', revision: 3,
  chargeCapacity: 12, requiredCapacity: 18, shipId: 'dione', shipAtStation: true, shipCommitted: false,
  shipCapacity: 4, ...change,
});
const result = (payload: Readonly<Record<string, unknown>>, change: Record<string, unknown> = {}) => ({
  type: 'ancient-station-reactor-result', status: 'committed', sessionId: 's1', requestId: payload.requestId,
  shipId: 'dione', capacity: 4, chargeCapacity: 16, requiredCapacity: 18, revision: 4, activated: false, ...change,
});

beforeEach(() => {
  minted = 0;
  transport = createInMemoryCommandTransport();
  commands = createCommandClient(transport, () => `reactor-request-${++minted}`);
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({
    id: 's1', name: 'Fleet', joinCode: '1234', phase: 'active', ownerUid: 'owner', createdAt: '', updatedAt: '',
  }, {
    uid: 'dione-crew', sessionId: 's1', displayName: 'Engineer', role: 'player', seatId: 'dione-engineer',
    assignedRoleId: 'dione-engineer', activeConsoleRoleId: 'dione-engineer', fleetGroupId: 'fleet-1', joinedAt: '',
  });
  useSessionStore.getState().setSession({ ...useSessionStore.getState().session!, currentTurn: 2 } as GameSession);
  useSessionStore.getState().setConnection('live');
  useSessionStore.getState().setSessionSnapshotFreshness('server');
});

it('lets the ship crew cannibalise its Reactor into the liberated Station and shows the committed charge', async () => {
  let current = view();
  transport.handle((callable, payload) => {
    if (callable === 'getAncientStationReactorView') return current;
    current = view({ revision: 4, chargeCapacity: 16, shipCommitted: true });
    return result(payload);
  });
  render(<AncientStationReactorPanel />, { wrapper: Commands });

  const panel = await screen.findByRole('region', { name: 'Ancient Space Station Reactor' });
  expect(panel).toHaveTextContent('Station charge 12 of 18');
  fireEvent.click(within(panel).getByRole('button', { name: 'Cannibalise this ship\'s Reactor (4 charge)' }));

  await waitFor(() => expect(transport.calls.filter(({ callable }) => callable === 'contributeAncientStationReactor'))
    .toEqual([{ callable: 'contributeAncientStationReactor', payload: {
      sessionId: 's1', requestId: 'reactor-request-1', shipId: 'dione', expectedRevision: 3 } }]));
  expect(await within(panel).findByRole('status')).toHaveTextContent('Reactor committed // Station charge 16 of 18.');
  await waitFor(() => expect(within(panel).queryByRole('button', { name: /Cannibalise/ })).not.toBeInTheDocument());
});

it('retries the same Reactor commitment after a lost acknowledgement', async () => {
  let attempts = 0;
  transport.handle((callable, payload) => {
    if (callable === 'getAncientStationReactorView') return view();
    attempts += 1;
    if (attempts === 1) throw Object.assign(new Error('network'), { code: 'functions/unavailable' });
    return result(payload, { status: 'replayed' });
  });
  render(<AncientStationReactorPanel />, { wrapper: Commands });
  const panel = await screen.findByRole('region', { name: 'Ancient Space Station Reactor' });
  fireEvent.click(within(panel).getByRole('button', { name: /Cannibalise/ }));
  expect(await within(panel).findByRole('alert')).toHaveTextContent(/may already be committed/i);

  fireEvent.click(within(panel).getByRole('button', { name: 'Retry the same Reactor commitment' }));
  expect(await within(panel).findByRole('status')).toHaveTextContent('Reactor committed // Station charge 16 of 18.');
  const sends = transport.calls.filter(({ callable }) => callable === 'contributeAncientStationReactor');
  expect(sends.map(({ payload }) => payload.requestId)).toEqual(['reactor-request-1', 'reactor-request-1']);
});

it('announces New Eden Station when the commitment activates it', async () => {
  transport.handle((callable, payload) => callable === 'getAncientStationReactorView'
    ? view({ chargeCapacity: 15 })
    : result(payload, { chargeCapacity: 19, activated: true }));
  render(<AncientStationReactorPanel />, { wrapper: Commands });
  const panel = await screen.findByRole('region', { name: 'Ancient Space Station Reactor' });
  fireEvent.click(within(panel).getByRole('button', { name: /Cannibalise/ }));
  expect(await within(panel).findByRole('status')).toHaveTextContent('New Eden Station is active.');
});

it('shows nothing to a player the Station is not available to', async () => {
  transport.handle(() => ({ type: 'ancient-station-reactor-view', sessionId: 's1', status: 'unavailable' }));
  render(<AncientStationReactorPanel />, { wrapper: Commands });
  await waitFor(() => expect(transport.calls).toHaveLength(1));
  expect(screen.queryByRole('region', { name: 'Ancient Space Station Reactor' })).not.toBeInTheDocument();
});

it('explains why a ship away from the Station cannot commit its Reactor', async () => {
  transport.handle(() => view({ shipAtStation: false }));
  render(<AncientStationReactorPanel />, { wrapper: Commands });
  const panel = await screen.findByRole('region', { name: 'Ancient Space Station Reactor' });
  expect(panel).toHaveTextContent(/must be at the Station/i);
  expect(within(panel).queryByRole('button', { name: /Cannibalise/ })).not.toBeInTheDocument();
});

it('resends the same Reactor request after a cold reload of the console', async () => {
  window.sessionStorage.clear();
  let attempts = 0;
  transport.handle((callable, payload) => {
    if (callable === 'getAncientStationReactorView') return view();
    attempts += 1;
    if (attempts === 1) throw Object.assign(new Error('network'), { code: 'functions/unavailable' });
    return result(payload, { status: 'replayed' });
  });
  const first = render(<AncientStationReactorPanel />, { wrapper: Commands });
  fireEvent.click(within(await screen.findByRole('region', { name: 'Ancient Space Station Reactor' }))
    .getByRole('button', { name: /Cannibalise/ }));
  await screen.findByRole('alert');
  first.unmount();

  // A reload builds a fresh command client; only this tab's storage survives.
  commands = createCommandClient(transport, () => `reactor-request-${++minted}`);
  render(<AncientStationReactorPanel />, { wrapper: Commands });
  const panel = await screen.findByRole('region', { name: 'Ancient Space Station Reactor' });
  fireEvent.click(within(panel).getByRole('button', { name: /Cannibalise/ }));
  expect(await within(panel).findByRole('status')).toHaveTextContent('Reactor committed // Station charge 16 of 18.');
  const sends = transport.calls.filter(({ callable }) => callable === 'contributeAncientStationReactor');
  expect(sends.map(({ payload }) => payload.requestId)).toEqual(['reactor-request-1', 'reactor-request-1']);
  window.sessionStorage.clear();
});

it('shows the committed Reactor after a reload when the lost acknowledgement had committed', async () => {
  // Y3.2: the server committed the contribution, but its reply never arrived.
  window.sessionStorage.clear();
  let current = view();
  transport.handle((callable) => {
    if (callable === 'getAncientStationReactorView') return current;
    current = view({ revision: 4, chargeCapacity: 16, shipCommitted: true });
    throw Object.assign(new Error('network'), { code: 'functions/unavailable' });
  });
  const first = render(<AncientStationReactorPanel />, { wrapper: Commands });
  fireEvent.click(within(await screen.findByRole('region', { name: 'Ancient Space Station Reactor' }))
    .getByRole('button', { name: /Cannibalise/ }));
  await screen.findByRole('alert');
  first.unmount();

  commands = createCommandClient(transport, () => `reactor-request-${++minted}`);
  render(<AncientStationReactorPanel />, { wrapper: Commands });
  const panel = await screen.findByRole('region', { name: 'Ancient Space Station Reactor' });
  await waitFor(() => expect(panel).toHaveTextContent('Station charge 16 of 18'));
  expect(panel).toHaveTextContent('This ship\'s Reactor is committed to the Station.');
  expect(within(panel).queryByRole('button')).not.toBeInTheDocument();
  expect(transport.calls.filter(({ callable }) => callable === 'contributeAncientStationReactor')).toHaveLength(1);
  window.sessionStorage.clear();
});

it('tells the crew of a cannibalised ship why it can no longer act', async () => {
  // #578: the server refuses the ship's other actions; its crew sees why in plain copy.
  transport.handle(() => view({ revision: 4, chargeCapacity: 16, shipCommitted: true }));
  render(<AncientStationReactorPanel />, { wrapper: Commands });
  const panel = await screen.findByRole('region', { name: 'Ancient Space Station Reactor' });
  expect(panel).toHaveTextContent('This ship\'s Reactor is committed to the Station.');
  expect(panel).toHaveTextContent(
    'The ship was cannibalised for its Reactor and can no longer move, jump or use its consoles.');
});

it('loads the Station once the reloaded console regains live session authority', async () => {
  // Y3.2: a cold reload renders from the cached session first; the panel must
  // read the Station when the live server snapshot returns, not only on mount.
  useSessionStore.getState().setSessionSnapshotFreshness('cache');
  transport.handle(() => view({ revision: 4, chargeCapacity: 7, shipCommitted: true }));
  render(<AncientStationReactorPanel />, { wrapper: Commands });
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Ancient Space Station Reactor' }))
    .not.toBeInTheDocument());

  act(() => useSessionStore.getState().setSessionSnapshotFreshness('server'));
  const panel = await screen.findByRole('region', { name: 'Ancient Space Station Reactor' });
  expect(panel).toHaveTextContent('Station charge 7 of 18');
});
