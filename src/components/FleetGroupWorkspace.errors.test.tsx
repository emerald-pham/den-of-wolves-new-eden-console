import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import FleetGroupWorkspace from './FleetGroupWorkspace';

vi.mock('@/lib/firestore', () => ({ subscribeConnectedPlayers: () => vi.fn(), subscribeSessionPlayers: () => vi.fn() }));

let transport: InMemoryCommandTransport;

beforeEach(() => {
  transport = createInMemoryCommandTransport(() => {
    throw Object.assign(new Error('fleet-2 roster lookup failed at shard 3 for uid bridge'), { code: 'functions/permission-denied' });
  });
  useSessionStore.getState().reset();
  useSessionStore.setState({ session: { id: 's1', phase: 'active', currentTurn: 3, gmNavigationRevision: 1,
    playerDiscovery: { groupId: 'fleet-2', revision: 1, knownCoordinates: [] } } as never,
  me: { uid: 'alice', sessionId: 's1', role: 'gm', fleetGroupId: 'fleet-2' } as never,
  connection: 'live', sessionSnapshotFreshness: 'server',
  gmInstance: { id: 'bridge', sessionId: 's1', uid: 'alice' } as never });
});

it('shows normalised copy instead of the server text when the group notes are refused', async () => {
  render(<CommandClientContext.Provider value={createCommandClient(transport)}><FleetGroupWorkspace /></CommandClientContext.Provider>);

  expect(await screen.findByText('This command is not available to the current station.')).toBeVisible();
  expect(transport.calls).toContainEqual({ callable: 'readFleetGroupMessages',
    payload: { sessionId: 's1', expectedGroupId: 'fleet-2' } });
  expect(screen.queryByText(/shard 3/)).not.toBeInTheDocument();
});
