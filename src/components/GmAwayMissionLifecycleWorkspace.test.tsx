import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import GmAwayMissionLifecycleWorkspace from './GmAwayMissionLifecycleWorkspace';
import { useSessionStore } from '@/store/useSessionStore';
import { createCommandClient } from '@/lib/commandClient';
import { CommandClientContext } from '@/lib/commandClientContext';
import { createInMemoryCommandTransport } from '@/lib/inMemoryCommandTransport';
const mocks = vi.hoisted(() => ({ open: vi.fn(), create: vi.fn(), deliver: vi.fn() }));
vi.mock('@/lib/awayMissionLifecycleService', () => ({
  createCurrentAwayMissionLifecycleActions: mocks.create,
}));
beforeEach(() => {
  useSessionStore.getState().reset();
  mocks.open.mockReset().mockResolvedValue(undefined);
  mocks.deliver.mockReset().mockResolvedValue(undefined);
  mocks.create.mockReturnValue({ openDiscards: mocks.open, facilitatorDropOff: mocks.deliver });
});
const publicState = {
  missionId: 'mission-1', groupId: 'fleet-1', siteCode: 'D', revision: 0,
  phase: 'awaiting-card-selection', status: 'active', overrun: false,
  missionLeaderUid: 'alice', participantCount: 1, opportunities: [{ id: 'D-1', label: 'Supplies' }],
  requestCounts: [], outcomes: null, rewards: null, specialRewards: null,
  custody: { status: 'mission-leader', holderUid: 'alice', shipId: null }, legalDropOffShipIds: [],
} as const;
function seed() {
  const store = useSessionStore.getState();
  store.setSession({ id: 's1', phase: 'active' } as never);
  store.setMe({ uid: 'gm1', sessionId: 's1', role: 'gm' } as never);
  store.setGmInstance({ id: 'bridge', sessionId: 's1', uid: 'gm1' } as never);
  useSessionStore.setState({ connection: 'live', sessionSnapshotFreshness: 'server' });
  store.setGmAwayMissionHandPointers([{
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-1', handId: 'hand-1',
    phase: 'awaiting-card-selection', revision: 0, discarded: false, lifecyclePublicState: publicState,
  } as never]);
}
it('mounts the real facilitator lifecycle action without reading or rendering any participant hand', () => {
  seed();
  const transport = createInMemoryCommandTransport();
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <GmAwayMissionLifecycleWorkspace />
  </CommandClientContext.Provider>);
  fireEvent.click(screen.getByRole('button', { name: 'Open private discards' }));
  expect(mocks.open).toHaveBeenCalledOnce();
  // The facilitator actions send through the panel's command transport.
  expect(mocks.create).toHaveBeenCalledWith(expect.any(Function), 's1', 'gm1', transport);
  expect(screen.queryByRole('region', { name: 'Your private mission cards' })).toBeNull();
});
it('closes facilitator controls when the accepted session projection is stale', () => {
  seed();
  useSessionStore.setState({ connection: 'offline', sessionSnapshotFreshness: 'cache' });
  render(<GmAwayMissionLifecycleWorkspace />);
  expect(screen.queryByRole('button', { name: 'Open private discards' })).toBeNull();
});
it('refuses mixed mission revisions rather than selecting an older participant pointer', () => {
  seed();
  const first = useSessionStore.getState().gmAwayMissionHandPointers[0]!;
  useSessionStore.getState().setGmAwayMissionHandPointers([
    first, { ...first, participantUid: 'bob', handId: 'hand-2', revision: 1,
      lifecyclePublicState: { ...publicState, revision: 1 } } as never,
  ]);
  render(<GmAwayMissionLifecycleWorkspace />);
  expect(screen.queryByRole('button', { name: 'Open private discards' })).toBeNull();
});

// #598: the leader's only drop-off ship reached New Eden, so the facilitator finishes the mission.
function seedResolved(closures: Record<string, unknown>) {
  seed();
  const resolved = { ...publicState, revision: 4, phase: 'resolved', status: 'resolved',
    rewards: [{ opportunityId: 'D-1', branch: 'success', resources: { food: 2 }, effects: [], bulkHaulageApplied: false }] };
  useSessionStore.getState().setSession({ id: 's1', phase: 'active', activeVesselIds: ['aegis', 'icebreaker', 'shepherd'],
    shipActionClosures: closures, shipDamage: { shepherd: { destroyed: true, damagedSystemIds: [] } } } as never);
  useSessionStore.getState().setGmAwayMissionHandPointers([{
    sessionId: 's1', participantUid: 'alice', missionId: 'mission-1', handId: 'hand-1',
    phase: 'resolved', revision: 4, discarded: true,
    lifecyclePublicState: { ...resolved, legalDropOffShipIds: ['aegis'] },
  } as never]);
}
it('lets the facilitator deliver a mission whose only drop-off ship reached New Eden to a ship in play (#598)', () => {
  seedResolved({ aegis: { reason: 'reached-new-eden', via: 'ring', cycle: 3 } });
  render(<GmAwayMissionLifecycleWorkspace />);
  const choices = screen.getByRole('combobox', { name: 'Ship in play for the rewards' });
  expect([...choices.querySelectorAll('option')].map((option) => option.textContent)).toEqual(['ICEBREAKER']);
  fireEvent.click(screen.getByRole('button', { name: 'Deliver mission rewards to selected ship' }));
  expect(mocks.deliver).toHaveBeenCalledWith('icebreaker');
});
it('lets the facilitator deliver a resolved mission that froze no drop-off ship at all (#605)', () => {
  seedResolved({});
  const [pointer] = useSessionStore.getState().gmAwayMissionHandPointers as unknown as Array<{ lifecyclePublicState: object }>;
  useSessionStore.getState().setGmAwayMissionHandPointers([{ ...pointer,
    lifecyclePublicState: { ...pointer!.lifecyclePublicState, legalDropOffShipIds: [] } } as never]);
  render(<GmAwayMissionLifecycleWorkspace />);
  const choices = screen.getByRole('combobox', { name: 'Ship in play for the rewards' });
  expect([...choices.querySelectorAll('option')].map((option) => option.textContent)).toEqual(['AEGIS', 'ICEBREAKER']);
  fireEvent.click(screen.getByRole('button', { name: 'Deliver mission rewards to selected ship' }));
  expect(mocks.deliver).toHaveBeenCalledWith('aegis');
});
it('offers no facilitator delivery while the leader still has a drop-off ship in play (#598)', () => {
  seedResolved({});
  render(<GmAwayMissionLifecycleWorkspace />);
  expect(screen.queryByRole('button', { name: 'Deliver mission rewards to selected ship' })).toBeNull();
});
it('lists the mission\'s own fleet group first and chooses its ship by default, keeping other groups (server review 10)', () => {
  seedResolved({ aegis: { reason: 'reached-new-eden', via: 'ring', cycle: 3 } });
  const session = useSessionStore.getState().session!;
  useSessionStore.getState().setSession({ ...session, activeVesselIds: ['aegis', 'dione', 'icebreaker', 'quellon'],
    shipFleetGroupIds: { aegis: 'fleet-1', dione: 'fleet-2', icebreaker: 'fleet-1', quellon: 'fleet-2' } } as never);
  render(<GmAwayMissionLifecycleWorkspace />);
  const choices = screen.getByRole('combobox', { name: 'Ship in play for the rewards' });
  expect([...choices.querySelectorAll('option')].map((option) => option.textContent))
    .toEqual(['ICEBREAKER', 'DIONE', 'QUELLON']);
  fireEvent.click(screen.getByRole('button', { name: 'Deliver mission rewards to selected ship' }));
  expect(mocks.deliver).toHaveBeenCalledWith('icebreaker');
});
// #620: the leader's frozen drop-off ship (AEGIS) is still in play, so only the
// server can say whether it has moved away from the mission's system. The console
// shows the server's list and decides nothing itself.
it('offers the facilitator delivery the server allows once the leader\'s drop-off ships have all moved away (#620)', async () => {
  seedResolved({});
  const transport = createInMemoryCommandTransport((callable, payload) => {
    if (callable !== 'readFacilitatorDropOffShips') throw new Error(`Unexpected ${callable}`);
    return { sessionId: payload.sessionId, missionId: payload.missionId, shipIds: ['aegis', 'icebreaker'] };
  });
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <GmAwayMissionLifecycleWorkspace />
  </CommandClientContext.Provider>);
  const choices = await screen.findByRole('combobox', { name: 'Ship in play for the rewards' });
  expect([...choices.querySelectorAll('option')].map((option) => option.textContent)).toEqual(['AEGIS', 'ICEBREAKER']);
  expect(transport.calls).toEqual([{ callable: 'readFacilitatorDropOffShips',
    payload: { sessionId: 's1', missionId: 'mission-1', instanceId: 'bridge' } }]);
  fireEvent.click(screen.getByRole('button', { name: 'Deliver mission rewards to selected ship' }));
  expect(mocks.deliver).toHaveBeenCalledWith('aegis');
});
it('offers no facilitator delivery when the server says the leader\'s route still stands (#620)', async () => {
  seedResolved({});
  const transport = createInMemoryCommandTransport(() => ({ sessionId: 's1', missionId: 'mission-1', shipIds: [] }));
  render(<CommandClientContext.Provider value={createCommandClient(transport)}>
    <GmAwayMissionLifecycleWorkspace />
  </CommandClientContext.Provider>);
  await vi.waitFor(() => expect(transport.calls).toHaveLength(1));
  expect(screen.queryByRole('button', { name: 'Deliver mission rewards to selected ship' })).toBeNull();
});
