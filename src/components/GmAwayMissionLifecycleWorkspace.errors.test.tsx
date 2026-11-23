import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type * as FirebaseModule from '@/lib/firebase';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport, type InMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
import GmAwayMissionLifecycleWorkspace from './GmAwayMissionLifecycleWorkspace';

vi.mock('@/lib/firebase', async (importOriginal) => ({
  ...(await importOriginal<typeof FirebaseModule>()),
  auth: () => ({ currentUser: { uid: 'gm1' } }),
}));

const publicState = {
  missionId: 'mission-1', groupId: 'fleet-1', siteCode: 'D', revision: 0,
  phase: 'awaiting-card-selection', status: 'active', overrun: false,
  missionLeaderUid: 'alice', participantCount: 1, opportunities: [{ id: 'D-1', label: 'Supplies' }],
  requestCounts: [], outcomes: null, rewards: null, specialRewards: null,
  custody: { status: 'mission-leader', holderUid: 'alice', shipId: null }, legalDropOffShipIds: [],
} as const;

let transport: InMemoryCommandTransport;

beforeEach(() => {
  transport = createInMemoryCommandTransport(() => {
    throw Object.assign(new Error('hand-1 discard ledger shard 4 locked by alice'), { code: 'functions/failed-precondition' });
  });
  const store = useSessionStore.getState();
  store.reset();
  store.setSession({ id: 's1', phase: 'active' } as never);
  store.setMe({ uid: 'gm1', sessionId: 's1', role: 'gm' } as never);
  store.setGmInstance({ id: 'bridge', sessionId: 's1', uid: 'gm1' } as never);
  useSessionStore.setState({ connection: 'live', sessionSnapshotFreshness: 'server' });
  store.setGmAwayMissionHandPointers([{
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-1', handId: 'hand-1',
    phase: 'awaiting-card-selection', revision: 0, discarded: false, lifecyclePublicState: publicState,
  } as never]);
});

it('shows normalised copy instead of the server text when opening discards is refused', async () => {
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <GmAwayMissionLifecycleWorkspace />
  </CommandClientContext.Provider>);

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Open private discards' })); });

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The command could not be completed. Refresh the live state and try again.');
  expect(transport.calls).toEqual([{ callable: 'commitAwayMissionLifecycleCommand', payload: expect.objectContaining({
    sessionId: 's1', missionId: 'mission-1', expectedRevision: 0, type: 'openDiscards', instanceId: 'bridge',
  }) }]);
  expect(screen.queryByText(/shard 4/)).not.toBeInTheDocument();
});
