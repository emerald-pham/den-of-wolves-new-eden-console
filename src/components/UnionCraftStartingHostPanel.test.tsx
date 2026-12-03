import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import { useSessionStore } from '@/store/useSessionStore';
import UnionCraftStartingHostPanel, { UnionCraftStartingHostPanelView } from './UnionCraftStartingHostPanel';

it('requires an explicit legal starting-host choice and shows the current saved host', async () => {
  const onChoose = vi.fn(), user = userEvent.setup();
  render(<UnionCraftStartingHostPanelView craftId="wobbly" hostShipIds={['quellon', 'refinery-124']} currentHostId={null} onChoose={onChoose} />);
  expect(screen.getByRole('button', { name: /save wobbly starting host/i })).toBeDisabled();
  expect(screen.queryByRole('option', { name: /aegis/i })).not.toBeInTheDocument();
  await user.selectOptions(screen.getByRole('combobox', { name: /wobbly starting host/i }), 'quellon');
  await user.click(screen.getByRole('button', { name: /save wobbly starting host/i }));
  expect(onChoose).toHaveBeenCalledWith('quellon');
});
it('retains the saved host while unavailable and never offers an offline mutation', () => {
  render(<UnionCraftStartingHostPanelView craftId="ally" hostShipIds={['shepherd', 'icebreaker']} currentHostId="shepherd" disabled onChoose={vi.fn()} />);
  expect(screen.getByText(/saved host: shepherd/i)).toBeInTheDocument();
  expect(screen.getByRole('combobox')).toBeDisabled();
  expect(screen.getByRole('button')).toBeDisabled();
});
it('saves the chosen starting host through the injected command client and reports the receipt', async () => {
  const user = userEvent.setup();
  const transport = createInMemoryCommandTransport((_callable, payload) => ({
    status: 'committed', sessionId: payload.sessionId, requestId: payload.requestId, craftId: payload.craftId,
    hostShipId: payload.hostShipId, setupRevision: (payload.expectedSetupRevision as number) + 1,
  }));
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Fleet', joinCode: '1234', phase: 'casting', currentTurn: 0,
    ownerUid: 'gm', createdAt: '', updatedAt: '', setupRevision: 4, setupConfirmed: true,
    activeRoleIds: ['joint-engineering-quellon-refinery'], activeVesselIds: ['quellon', 'refinery-124'],
    shuttleDockings: [],
  }, { uid: 'gm', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null, joinedAt: '' });
  useSessionStore.getState().setGmInstance({ id: 'bridge', sessionId: 's1', uid: 'gm', name: 'Bridge', deviceLabel: 'Test browser', claimedAt: '' });
  useSessionStore.getState().setConnection('live'); useSessionStore.getState().setSessionSnapshotFreshness('server');
  render(<CommandClientContext.Provider value={createCommandClient(transport, () => 'host1')}>
    <UnionCraftStartingHostPanel />
  </CommandClientContext.Provider>);

  await user.selectOptions(screen.getByRole('combobox', { name: /wobbly starting host/i }), 'quellon');
  await user.click(screen.getByRole('button', { name: /save wobbly starting host/i }));

  expect(await screen.findByRole('status')).toHaveTextContent('Starting host saved. Check the live docking list before starting play.');
  expect(transport.calls).toEqual([{ callable: 'setUnionCraftStartingHost', payload: {
    sessionId: 's1', instanceId: 'bridge', requestId: 'host1', expectedSetupRevision: 4, craftId: 'wobbly', hostShipId: 'quellon',
  } }]);
});
it('shows the client guard copy when the setup cannot be chosen now, not a generic failure (C4)', async () => {
  const user = userEvent.setup();
  const transport = createInMemoryCommandTransport();
  useSessionStore.getState().reset();
  useSessionStore.getState().setIdentity({ id: 's1', name: 'Fleet', joinCode: '1234', phase: 'casting', currentTurn: 0,
    ownerUid: 'gm', createdAt: '', updatedAt: '', setupConfirmed: true,
    activeRoleIds: ['joint-engineering-quellon-refinery'], activeVesselIds: ['quellon', 'refinery-124'],
    shuttleDockings: [],
  }, { uid: 'gm', sessionId: 's1', displayName: 'GM', role: 'gm', seatId: null, joinedAt: '' });
  useSessionStore.getState().setGmInstance({ id: 'bridge', sessionId: 's1', uid: 'gm', name: 'Bridge', deviceLabel: 'Test browser', claimedAt: '' });
  useSessionStore.getState().setConnection('live'); useSessionStore.getState().setSessionSnapshotFreshness('server');
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <UnionCraftStartingHostPanel />
  </CommandClientContext.Provider>);
  await user.selectOptions(screen.getByRole('combobox', { name: /wobbly starting host/i }), 'quellon');
  await user.click(screen.getByRole('button', { name: /save wobbly starting host/i }));
  expect(await screen.findByRole('status')).toHaveTextContent('The setup request is invalid.');
  expect(transport.calls).toEqual([]);
});
it('names an unplaced craft and how to place it, without blocking anything (#620)', () => {
  render(<UnionCraftStartingHostPanelView craftId="ally" hostShipIds={['shepherd', 'icebreaker']} currentHostId={null} onChoose={vi.fn()} />);
  expect(screen.getByRole('note', { name: 'Ally placement' })).toHaveTextContent(
    'Ally has no starting host. Choose Shepherd or Icebreaker below and save it before you start production. ' +
    'Start is still allowed, but an unplaced Ally stays out of play.');
  expect(screen.getByRole('combobox', { name: /ally starting host/i })).toBeEnabled();
});
it('drops the placement hint once the craft has a saved host (#620)', () => {
  render(<UnionCraftStartingHostPanelView craftId="wobbly" hostShipIds={['quellon', 'refinery-124']} currentHostId="quellon" onChoose={vi.fn()} />);
  expect(screen.queryByRole('note', { name: 'Wobbly placement' })).not.toBeInTheDocument();
});
